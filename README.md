# chen-dsh-marketplace

**晨的 DSH 插件市场**：索引式 DSH 插件市场。本仓库人工只维护一份 `market-list.json`（清单），
`index.json` 由脚本根据清单和插件仓库生成；不存放、也不同步插件源码（`icons/` 里只放展示图标）。

- 市场标题：Chen's DSH Plugin Market / 晨的 DSH 插件市场
- 索引地址：<https://neilchenxie.github.io/chen-dsh-marketplace/index.json>
- 托管方式：GitHub Pages（`.github/workflows/pages.yml` 只发布 `index.json` 与 `icons/`）

当前收录：

| 插件 | 包名 | 来源 | 说明 |
|---|---|---|---|
| All Agent Browser Control / 全智能体浏览器控制桥 | `dsh-browser` | <https://gitee.com/xiechen121/all-agent-one-browser> 子目录 `agents/dsh/dsh-browser-control`，`ref: main` | 纯工具插件（不含技能），通过浏览器扩展提供 `browser_*` 工具；需先加载配套扩展 |

## 一、结构

```
chen-dsh-marketplace/
├─ market-list.json           ★ 人工维护：展示字段 + 仓库 + ref（不写版本）
├─ index.json                 脚本生成物：build-index.mjs 从清单 + 插件仓库生成，别手改
├─ icons/dsh-browser.png      索引引用的图标（相对 index.json 解析）
├─ scripts/
│  ├─ update.mjs              ★ 一条命令：inspect → build-index → validate-index
│  ├─ inspect-repo.mjs        看清单指向的仓库：提交、骨架、技能、问题
│  ├─ build-index.mjs         读 market-list.json 生成 index.json（含 versions）
│  ├─ validate-index.mjs      用 DSH 自带校验器预检（找不到时用内置等价检查）
│  ├─ test-provider.mjs       用假 ctx 直测「技能提供方」组合包（需 --package）
│  ├─ serve-index.mjs         本地托管 index.json + icons/
│  └─ lib/                    remote-repo / compact-json / fallback-validator
├─ docs/{hosting.md,workflow.md}
├─ .github/workflows/pages.yml  校验并发布索引到 GitHub Pages
├─ .cache/repos/              远端仓库的 bare 镜像（自动创建，已 gitignore）
├─ AGENTS.md                  维护手册（AI / 人工增改插件前先读）
└─ LICENSE                    MIT
```

## 二、本地跑通

```bash
# 1) 检查仓库 → 由 market-list.json 生成 index.json → 校验
node scripts/update.mjs

# 2) 本地托管，把 http://127.0.0.1:8790/index.json 加到 DSH「发现 → 添加索引源」
node scripts/serve-index.mjs
```

`update.mjs` 等价于依次执行 `inspect-repo.mjs → build-index.mjs → validate-index.mjs`，
任一步失败会立即停下并指出是哪一步；`--no-inspect` / `--no-validate` 可跳过对应步骤。
所有命令都在仓库根目录执行。

## 三、在 DSH 里使用

1. 在 DSH 的「发现 → 管理索引源」添加索引地址
   `https://neilchenxie.github.io/chen-dsh-marketplace/index.json`（或刷新已有索引源，缓存 10 分钟）；
2. 在市场中安装 `dsh-browser`；
3. 重启 DSH 后生效（市场不支持原地升级：升级时先卸载再安装）。

装 `dsh-browser` 之后，还需要在 Chrome / Edge 里加载配套的 All Agent Browser Control 扩展，
插件本身的具体配置见其仓库 README。

## 四、维护与发布

- **改技能 / 发新版**：在插件仓库改内容 → 升 `package.json` 的版本 → push → 本仓库跑
  `node scripts/update.mjs` → 提交并 push 本仓库；GitHub Actions 会校验并发布到 Pages。
- **新增插件**：按 [AGENTS.md](AGENTS.md) 第 1 节操作。插件仓库必须公开可匿名读取（公开市场），
  且具备 DSH 组合包骨架；没有骨架时按 AGENTS.md 1.4 补齐
  （可选工具：`dsh-plugin-creator`，见 <https://gitee.com/xiechen121/fhdi-creator-skills>）。
- **回滚**：把清单里的 `ref` 改成旧提交的 40 位 SHA，再跑 `node scripts/update.mjs`。
- 详细流程：[docs/workflow.md](docs/workflow.md)；托管说明：[docs/hosting.md](docs/hosting.md)。

`market-list.json` 的规则详见 AGENTS.md：不写版本号、不写技能列表（技能由组合包自己扫描
`skills/`），`title` / `description` 优先照抄插件仓库的 `locale/{zh,en}.json`；
仓库没有 `locale/` 时才退回 `package.json`。现有 `dsh-browser` 上游没有 `locale/`，
卡片文案沿用原市场人工维护的版本（以清单为准）。

## 五、说明

- 本仓库的 `index.json` 是生成物，任何时候都不要手改；
- 市场仓库公开，只应登记匿名 https 可安装的插件仓库；私有仓库既列不出也装不上；
- 托管硬要求：2xx 不跳转、≤128 MiB、15 秒内响应完、UTF-8 JSON；Gitee raw 会 302，不能当索引源。
