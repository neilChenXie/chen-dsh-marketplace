# 发版流程

前提：插件仓库（或 `repository.directory` 指向的子目录）已经有 DSH 组合包骨架
（`package.json` 的 `dsh.bundle.patch`、`cordis.patch.yml`、`lib/index.js`，推荐还有 `locale/`、`icon.svg`；
有技能时要有 `skills/`）。没有骨架时按 [AGENTS.md](../AGENTS.md) 第 1.4 节补齐；
可选工具是 `dsh-plugin-creator`（<https://gitee.com/xiechen121/fhdi-creator-skills>）。

## 一、改内容 → 发新版

```bash
# 1) 在插件仓库里改 skills/… 或插件代码，并升版本（市场按版本区分，同版本不能重复发）
#    编辑 <插件仓库>/package.json 的 "version"，例如 1.0.1 → 1.0.2

# 2) 提交推送（推送前先征得用户同意）
cd <插件仓库>
git add -A
git commit -m "feat: 更新 xxx"
git push

# 3) 回到市场仓库：重新生成索引
cd <市场仓库克隆目录>
node scripts/update.mjs

# 4) 校验通过后提交并推送；Actions 会自动部署到 GitHub Pages
git add -A
git commit -m "chore: 更新 <插件名> 至 x.y.z"
git push
```

`update.mjs` 依次跑 `inspect-repo.mjs`（看仓库）、`build-index.mjs`（生成 `index.json`）、
`validate-index.mjs`（校验索引），任一步失败立即停止。其中 `build-index` 以 `market-list.json`
为准**整份重写 `index.json`**：展示字段取自清单，`versions` 由脚本解析。它把 `ref` 解析成 40 位提交，
版本号直接取插件仓库 `package.json` 的 `version`——所以不需要再手工同步版本号。

### 清单 / 索引各字段由谁维护

| 字段 | 维护方式 | 说明 |
|---|---|---|
| `market-list.json` 的 `title` / `description` | 手写 | 市场标题与简介（写进索引） |
| `market-list.json` 的 `metadata.categories` / `metadata.labels` | 手写 | 声明池；插件要引用某个 id，必须先在顶层声明 |
| `plugins[].name` | 手写 | npm 包名（也是安装目标名） |
| `plugins[].ref` | 手写 | **私有字段，DSH 会忽略**。脚本据此解析提交，缺省 `main`；也可以直接写 40 位提交做回滚 |
| `plugins[].title` / `description` / `icon` / `author` / `homepage` | 手写 | 展示字段；图标文件放仓库根 `icons/`，这里写相对路径 |
| `plugins[].repository.url` | 手写 | 脚本用它解析提交；必须是 https |
| `plugins[].repository.directory` | 手写 | 组合包在仓库子目录时才写 |
| `plugins[].metadata.category` / `labels` / `keywords` | 手写 | `category` 与 `labels` 必须在顶层 `metadata` 里已声明 |
| `index.json` 的 `format` | **脚本** | 恒为 `1` |
| `plugins[].versions[].version` | **脚本** | 取自插件仓库 `package.json` 的 `version`（精确 SemVer） |
| `plugins[].versions[].publishTimestamp` | **脚本** | 该提交的时间（读本地镜像的 `git log -1 --format=%ct`）；取不到时用本机当前时间 |
| `plugins[].versions[].source.type` | **脚本** | 恒为 `git` |
| `plugins[].versions[].source.url` | **脚本** | 由 `repository.url` 规范化（去 `.git` 与结尾斜杠） |
| `plugins[].versions[].source.commit` | **脚本** | `git ls-remote` 把 `ref` 解析成 40 位 SHA |
| `plugins[].versions[].source.path` | **脚本** | 由 `repository.directory` 复制 |
| `plugins[].versions[].engines` | **脚本** | 沿用已有条目的 `engines` |

`build-index` 对版本的三种处理：

| 情况 | 结果 |
|---|---|
| `ref` 已指向旧 `index.json` 里的某个提交 | 沿用那条记录（**不碰仓库内容**，只一次 `git ls-remote`） |
| 是新提交 | 读远端 `package.json` 的 `version` 与提交时间，插到 `versions` 头部 |
| 版本号已存在（同版本重新发布） | 用新条目替换旧的那条（校验器不允许同插件内版本号重复） |

旧版本一律保留在数组里，回滚时直接可用。清单里删掉的插件不会出现在新索引里。
生成结果与上一份 `index.json` 完全一致时不写文件，所以重复跑不会产生空 diff。

### 什么时候跑 validate

`update.mjs` 每次都会跑。单独跑也可以：

```bash
node scripts/validate-index.mjs
```

它优先用 DSH 运行时里的真校验器（在 `$DSH_HOME/profiles/*/node_modules` 里找），
找不到时退回内置等价检查。它拦的是「DSH 加载时才报错、而且报错不指出文件」的这几类：

- `format` 不是 `1`；
- 版本号不是精确 SemVer（写成 `^1.0.1` 就会挂）；
- `source.commit` 不是小写 40 位；
- `publishTimestamp` 不是 Unix **秒**整数（写成毫秒会超上限）；
- 插件的 `category` / `labels` 引用了顶层没声明的 id；
- 同一个插件的 `versions` 里版本号重复。

GitHub Actions 在发布前也会跑一次同样的校验。

## 二、在 DSH 侧生效

1. 确认 GitHub Actions 的 `Deploy market index to GitHub Pages` 已成功；
2. 「发现 → 管理索引源…」→ 刷新（或等 10 分钟缓存过期）；
3. 卡片显示**有新版本**；
4. 市场不支持原地升级 → **先卸载**再安装新版本；
5. 重启 DSH，新会话里技能才是新正文（已加载的旧正文会留在历史里）。

## 三、回滚

索引里旧版本一直都在（同一个插件可以列多个 `versions`），三种做法：

- **改 ref**（推荐）：把插件的 `ref` 从 `main` 改成旧提交的 40 位 SHA，跑 `node scripts/update.mjs`，
  它认 40 位 SHA，会把那一版重新放进 `versions` 头部；
- **长期支持多版本**：`versions` 里的旧条目不会被脚本删除，保持原样即可，市场按数组顺序/版本号区分。

## 四、新增一个插件包

1. 复制 `market-list.json` 里 `plugins[]` 的一个条目，改 `name` / `ref` / `repository.url`（有子目录就加
   `repository.directory`）/ `icon` / 文案，按 AGENTS.md 1.1 先确认仓库是公开 https 可读；
2. 新仓库同样要有骨架：按 [AGENTS.md](../AGENTS.md) 1.4 补齐；
3. `node scripts/update.mjs` → 生成 `index.json`（自动补上 `versions`）并校验；
4. 提交并 push（GitHub Actions 发布）；DSH 刷新索引源 → 安装 → 重启。

## 五、技能列表要写进清单吗

不需要另外写技能清单字段。技能发现由组合包里的提供方扫包内 `skills/<name>/SKILL.md` 完成；
清单与索引只描述「包在哪、什么版本、怎么展示」。但 `description` 里要**用文字列出技能名**，方便用户在卡片上
直接看出装完能拿到哪些技能；想核对仓库里到底有哪些技能，跑 `node scripts/inspect-repo.mjs`
（读 `.cache/repos` 下的本地镜像，不调 API；纯工具插件会显示「技能：无」）。

## 六、当前首期插件：dsh-browser

- 仓库：<https://gitee.com/xiechen121/all-agent-one-browser>，子目录 `agents/dsh/dsh-browser-control`；
- 纯工具插件，不含 `skills/`，卡片文案沿用原市场人工维护的版本（见 AGENTS.md 的例外说明）；
- 它注册的是 `browser_*` 工具而不是 skills 提供方，所以 `test-provider.mjs` 不适用于它；
- 需先在 Chrome / Edge 加载配套的 All Agent Browser Control 扩展。

## 七、排错

| 现象 | 原因 | 处理 |
|---|---|---|
| inspect 报「提交不在远端」/「打包骨架：缺失」 | 该提交真没 push、仓库私有、`repository.directory` 写错，或者镜像里拉不到（`git ls-remote` 能解析但 clone/fetch 被网络挡住） | 先确认已 push 与仓库公开；检查 `repository.directory`；再手动 `git ls-remote <仓库>` 试一次；确认是缓存问题时删 `.cache/repos` 重跑 |
| build-index 报「读不到 … 下的 package.json」 | 提交没 push、子目录路径错或镜像拉取失败 | 同上 |
| build-index 报「version 不是精确 SemVer」 | 插件仓库 `package.json` 写成了 `^1.0.1` 之类的范围 | 改成精确版本号 |
| validate 报 `references undeclared id` | 插件的 `category` / `labels` 不在顶层 `metadata` 里 | 先在 `metadata.categories` / `metadata.labels` 加声明 |
| validate 报 `must use https:` | 仓库地址写成了 `http://` | 改成 `https://` |
| 装的时候 `ERR_PNPM_FETCH_404` 指向 json 之外的包 | 组合包声明了外部依赖，而安装环境的 registry 取不到 | 组合包应尽量保持零依赖 |
| 装上但看不到技能 | `files` 没包含 `skills/`、技能 frontmatter 缺 name/description、或没重启 | `npm pack --dry-run` 检查内容；`test-provider.mjs --package …` 检查提供方（仅技能包）；重启 DSH |
| Actions 发布失败 | Pages 未启用或 Source 不是 GitHub Actions，或校验未通过 | 看 Actions 日志；把 Settings → Pages → Source 设为 GitHub Actions；修好后重新 push |
