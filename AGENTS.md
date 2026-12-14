# AGENTS.md —— 市场索引维护手册

本仓库只生产一份 **DSH 插件市场索引**：人工维护 `market-list.json`，脚本生成 `index.json`。
插件本体在各自的插件仓库（GitHub / Gitee / git），**本仓库不含任何插件源码**（`icons/` 里是展示图标）。

当前市场：**晨的 DSH 插件市场**（`chen-dsh-marketplace`），索引地址
<https://neilchenxie.github.io/chen-dsh-marketplace/index.json>。推送到 `main` 后由
`.github/workflows/pages.yml` 校验并发布 `index.json` 与 `icons/` 到 GitHub Pages。

本文件有两部分：**第 1 节 新增插件**（用户给了一个 git 链接）、**第 2 节 更新插件**。
动手前先读第 0 节，收尾统一过第 3 节。

## 0. 铁律与工具

| 文件 | 谁写 | 说明 |
|---|---|---|
| `market-list.json` | **人工** | 唯一事实来源：市场文案 + 仓库地址 + `ref` |
| `index.json` | **脚本** | `build-index.mjs` 整份重写，手改会被覆盖 |
| `icons/*` | 人工 | 清单里的 `icon` 是相对 `index.json` 的路径 |
| `scripts/*.mjs` | 人工 | 改脚本前先读文件头注释 |
| `.cache/repos/` | 脚本 | 远端 bare 镜像，可随时删，脚本自动重建；可用 `DSH_MARKET_REPO_CACHE` 改位置 |
| `.github/workflows/pages.yml` | 人工 | 校验索引并发布到 GitHub Pages |

六条铁律：

1. **清单里不写版本号**：版本来自插件仓库 `package.json` 的 `version`，清单没有 `versions` 字段。
2. **清单文案跟着仓库走**：`title`、`description` 以插件仓库 `locale/` 下（`zh.json`、`en.json`）的
   `meta.title`、`meta.description` 为准，中英各自对应；**仓库没有 `locale/` 目录时，才退回 `package.json`**
   （`description` 取 `package.json` 的 `description`，`title` 取它的开头）。`name` 始终取 `package.json` 的 `name`。
   > 现有 `dsh-browser` 是例外：上游没有 `locale/`，卡片文案沿用原市场人工维护的版本（以清单为准），
   > 不要因为脚本或检查改成 `package.json` 的英文原文；新增插件仍按本条规则处理。
3. **不手改 `index.json`**：所有变更都通过脚本产生，否则下一次 `update` 会把改动抹掉。
4. **不删 `index.json` 里的旧 `versions` 条目**：那是唯一的历史与回滚记录。
5. **不把插件源码复制进本仓库**：本仓库只描述「包在哪、什么版本、怎么展示」；`icons/` 只放图标。
6. **公开市场只收公开可装的包**：`repository.url` 必须是 https，且匿名 `git ls-remote` 可通；
   私有仓库无法列出/安装，不要登记。

### 命令一览

| 命令 | 作用 | 何时用 |
|---|---|---|
| `node scripts/update.mjs` | inspect → build → validate 三步串联 | **日常唯一入口** |
| `node scripts/update.mjs --no-inspect --no-validate` | 只重新生成 `index.json` | 只改市场文案 / 图标 |
| `node scripts/inspect-repo.mjs [--repo <url> --ref <ref> --name <name>]` | 看仓库：提交、骨架、技能、问题 | 新仓库探测、排错 |
| `node scripts/build-index.mjs [--list <清单>] [--index <输出>]` | 清单 → 索引 | 已包含在 update 里 |
| `node scripts/validate-index.mjs [--index-url <url>]` | 用 DSH 校验器预检（找不到时用内置等价检查） | 已包含在 update 里；CI 也跑 |
| `node scripts/serve-index.mjs [--port 8790]` | 本地托管 `index.json` + `icons/` | 给 DSH 加本地索引源 |
| `node scripts/test-provider.mjs --package <本地副本或 https 地址> [--commit <sha>]` | 假 ctx 直测**技能提供方** | 仅适用于注册了 skills 提供方的组合包 |

所有命令从**仓库根**执行。输出符号：`✔` = 已 pin 新提交、`=` = 已是最新、`↺` = 回滚（移回 `versions` 头部）。

组合包骨架不由本仓库维护。骨架缺失时按 1.4 补齐（可选工具：`dsh-plugin-creator`，
见 <https://gitee.com/xiechen121/fhdi-creator-skills>）。

## 1. 新增插件（用户提供一个 git 链接）

### 1.1 先把链接归一化成 https 并验证连通

索引只接受 **https** 的 git 地址：DSH 校验器拒绝 `http:` / `ssh:`，`build-index.mjs` 里的 `splitRepo`
也只解析 https。所以用户给的是 `git@…` 这类 SSH 形式时，先转换再登记，**不要原样抄进清单**。

| 用户给的 | 归一化后的 `repository.url` |
|---|---|
| `git@github.com:owner/repo.git` | `https://github.com/owner/repo` |
| `git@gitee.com:owner/repo.git` | `https://gitee.com/owner/repo` |
| `git@gitlab.example.com:group/sub/repo.git` | `https://gitlab.example.com/group/sub/repo` |
| `ssh://git@host:2222/owner/repo.git` | 协议/端口换过就推不出 https 地址 → 向用户要 https 地址 |
| `http://host/owner/repo` | `https://host/owner/repo`；证书有问题也要先问用户，不要擅自留在 http |

规则一句话：`git@<host>:<path>.git` → `https://<host>/<path>`；去掉结尾的 `.git` 与 `/`，多段子组路径原样保留。

转完立刻用 **git 通道**试连通（这正是脚本后面解析提交用的通道，通了才说明登记后能 pin 到版本）：

```bash
git ls-remote --heads https://<host>/<owner>/<repo>
```

| 结果 | 含义 | 下一步 |
|---|---|---|
| 打印出若干 `refs/heads/…` | 匿名 https 可读 | 通，继续 1.2 |
| `could not read Username` / `Authentication failed` / `repository not found` | 需要认证、是私有仓库或地址不对 | 停下来让用户确认/公开仓库（DSH 装包走匿名 https） |
| `Could not resolve host` | 域名解析不到 | 向用户要可达的地址 |

不要用 `git ls-remote git@…` 的成功推断 https 可用：SSH 用的是本机密钥，DSH 侧没有这份凭据。

`https://…/repo.git` 这种带 `.git` 的写法脚本会自动规范化，不用手改；但地址不能带用户名密码、query 或 fragment。

### 1.2 先补齐信息

| 信息 | 必需 | 来源 / 缺省 |
|---|---|---|
| 仓库 https 地址 | 必需 | 1.1 归一化的结果；只支持 https |
| `ref`（分支 / tag / 40 位提交） | 必需 | 用户没说就默认 `main` |
| 包名 `name` | 必需 | **以插件仓库 `package.json` 的 `name` 为准**（原样照抄）；小写 kebab-case |
| 市场标题 `title`（中英） | 必需 | **优先照抄该提交 `locale/{zh,en}.json` 的 `meta.title`**；没有 `locale/` 时才取 `package.json` 的 `description` 开头；`dsh-browser` 沿用清单现有文案 |
| 市场简介 `description`（中英） | 必需 | **优先照抄该提交 `locale/{zh,en}.json` 的 `meta.description`**；没有 `locale/` 时才退回 `package.json` 的 `description`；可润色但不要改意思；**技能组合包必须列出包含哪些技能**（格式见 1.7），纯工具插件写明不含技能及前置条件 |
| 图标 | 必需 | 取插件仓库里的图标或清单现有图标；放进本仓库 `icons/`。**不能凭空生成、不能挪用别家单位标志**——取不到就停下来问用户 |
| `category` / `labels` | 建议 | 现有池：`workflow`、`toolkit`；`skills`、`plugins`。新 id 要先在清单顶层声明 |
| `author` / `homepage` / `keywords` | 可选 | `homepage` 通常填仓库地址 |
| `repository.directory` | 可选 | 仅当 `package.json` 不在仓库根（同时要求 `skills/` 也在该子目录内，如有技能） |

> **文案来源优先级：`locale/` → `package.json`**。清单的 `title`、`description` 分别照抄该提交 `locale/zh.json`、
> `locale/en.json` 的 `meta.title`、`meta.description`（`description` 先照抄，再按 1.7 补技能清单）；
> 仓库根本没有 `locale/` 目录时，才退回 `package.json`：`description` 用它、`title` 取它的开头。
> **`title` 与 `description` 必须来自同一份 `locale`**：仓库里两者讲的是两件事时，先照抄，再提醒用户去插件仓库改
> `locale`，不要在本仓库自行改写标题或描述。插件仓库侧改了这两个字段，清单就要跟着改——新增（1.7）与更新（2.2）都一样。
> 现有 `dsh-browser` 没有 `locale/`，文案按原市场版本保留，是上述规则的唯一例外。
>
> 用户只给链接也能开工：先按 1.3 探测，包名、文案、图标通常在插件仓库里，草拟后请用户确认。

### 1.3 探测：这个仓库现在能不能装

```bash
node scripts/inspect-repo.mjs --repo https://gitee.com/<owner>/<repo> --ref main --name <name>
```

| 输出 | 含义 | 下一步 |
|---|---|---|
| `打包骨架：有（<name>@x.y.z，patch=…）` | 可直接登记 | 跳到 1.5 |
| `打包骨架：缺失` | 仓库还只是「一堆技能文件」，或 `repository.directory` 指错了 | 先做 1.4 |
| `技能：无（纯工具插件可忽略）` | 纯工具插件正常；若是技能包，说明没有可发现的技能 | 纯工具插件继续；技能包先修仓库 |
| `技能：N 个`，含「frontmatter 不完整」 | 装上也看不到有问题的技能 | 先修插件仓库，再回来 |
| `提交 <sha> 在 <url> 的远端读不到` | 没 push / 地址或权限不对 | 让用户确认 push 与地址 |
| `<repo> 上没有 ref「x」，退回默认分支 HEAD` | `ref` 写错 | 与用户确认分支或 tag |

对清单整体探测可直接跑 `node scripts/inspect-repo.mjs`（读 `market-list.json`，缺省退回 `index.json`）。
`repository.directory` 指向子目录时，检查只看该子目录内的 `package.json`、`skills/` 与 patch 文件。

### 1.4 骨架缺失：补齐 DSH 组合包骨架

市场装的是**组合包**，插件仓库（或 `repository.directory` 指向的子目录）根至少要有：

- `package.json`：`name`、精确 SemVer 的 `version`、`description`、`files`（包含 `lib/`、`cordis.patch.yml`，如有技能还要有 `skills/`），
  并声明 `"dsh": { "bundle": { "patch": "./cordis.patch.yml" } }`；
- `cordis.patch.yml`：声明插件 id、name 与默认配置，`id`/`name` 与包名一致；
- `lib/index.js`：可加载的插件入口，导出 `name`（与包名一致）；
- 展示元数据（推荐）：`locale/zh.json`、`locale/en.json`（`meta.title` / `meta.description`）、`icon.svg`；
- 如有技能：`skills/<skill-name>/SKILL.md`，frontmatter 含 `name` 与 `description`。

可选工具：`dsh-plugin-creator` 技能（<https://gitee.com/xiechen121/fhdi-creator-skills>）可在本地克隆里
初始化/更新这套骨架，并替换掉模板里的包名、版本、导出名与文案，**不动 `skills/`**。不依赖该工具时按上面的
清单手工补齐也可以。骨架补好后自检：

```bash
cd /tmp/<name>
node -e "JSON.parse(require('fs').readFileSync('package.json','utf8'));console.log('package.json ok')"
node -e "import('./lib/index.js').then(m=>console.log('plugin:',m.name))"
npm pack --dry-run      # 确认 lib/、locale/、cordis.patch.yml、icon.svg、skills/（如有）都在
git add -A
git commit -m "chore: 补齐 DSH 组合包骨架"
git push                # 推送前先征得用户同意
```

自检后回到本仓库重跑 1.3，确认变成 `打包骨架：有`。

### 1.5 图标落到本仓库

```bash
cp /tmp/<name>/icon.svg icons/<name>.svg
```

清单里写 `"icon": "icons/<name>.svg"`（相对路径，不要写 http 地址或绝对路径）。
取不到图标就停下来问用户，不要生成或挪用别家标志。

### 1.6 需要时先在顶层补声明

清单顶层 `metadata.categories` / `metadata.labels` 是**声明池**：插件里的 `metadata.category`、
`metadata.labels` 引用了没有声明的 id，`validate` 会直接报 `references undeclared id`。
新增类别/标签时，先在顶层加：

```json
"metadata": {
  "categories": { "workflow": { "title": { "en": "Workflows", "zh": "工作流" } } },
  "labels": { "skills": { "title": { "en": "Skills", "zh": "技能" } } }
}
```

当前标签池：`skills`（技能）、`plugins`（插件）。纯工具插件（如 `dsh-browser`）用 `plugins`。

### 1.7 写入 `market-list.json`

在 `plugins` 数组末尾加一条（**不要写 `versions`**）：

```json
{
  "name": "<name>",
  "ref": "main",
  "title": { "en": "<English Title>", "zh": "中文标题" },
  "description": {
    "en": "<one-line purpose>. Skills: <skill-a>, <skill-b>.",
    "zh": "<一句话用途>。技能：<技能 a>、<技能 b>。"
  },
  "icon": "icons/<name>.svg",
  "author": "<作者>",
  "homepage": "https://github.com/<owner>/<repo>",
  "repository": { "url": "https://github.com/<owner>/<repo>" },
  "metadata": {
    "category": "toolkit",
    "labels": ["plugins"],
    "keywords": ["dsh-plugin"]
  }
}
```

`repository.directory` 只在包在子目录时才加，且要确认该子目录里自带 `skills/`（如有技能）。

`description` 的写法（**新增与更新都要遵守**）：

1. 先一句话说清这个包**能干什么**：**直接照抄该提交 `locale/{zh,en}.json` 的 `meta.description`**；仓库没有
   `locale/` 目录时才退回 `package.json` 的 `description`；可润色但不要改意思；
2. 技能包再补技能清单：中文 `技能：a、b`，英文 `Skills: a, b.`，收尾用中文句号 / 英文句点；
3. 清单必须与**该提交**里 `skills/` 下的目录名**完全一致**——不写缩写、不漏、不写已删的，顺序同 `ls skills/`；
4. 技能名本身是英文 kebab-case，中英文都用原样，不要音译；
5. 技能有增删就同步改清单，只改技能正文则不用（见 2.1）；
6. 纯工具插件（没有 `skills/`）写明不含技能与前置条件，例如 `dsh-browser` 的「No skills bundled; …」；
7. 写完**回头看 `title`**：`title` 与 `description` 必须摘自**同一份 `locale`**（没有 `locale/` 时同出自
   `package.json`）；仓库里两者讲的是两件事时，如实照抄，再提醒用户去插件仓库统一 `locale`，不要只在清单里改一半。

### 1.8 生成并校验

```bash
node scripts/update.mjs
```

正常的样子：

```
✔ <name>@1.0.0 ← main 3c35adda（versions 共 1 条）
已写入 index.json
✅ 索引通过校验（内置降级检查）
```

报错按第 4 节处理，**不要**为了让它通过去手改 `index.json`。

### 1.9 交付给用户

- 报告：插件名、版本、pin 到的提交、**包含哪些技能（或为纯工具插件）**、`validate` 结果、图标路径；
- 提交并推送本仓库后，GitHub Actions 会自动校验并部署到 GitHub Pages；确认 workflow 成功；
- 说明生效方式：DSH「发现 → 管理索引源」添加/刷新索引源（缓存 10 分钟）→ 安装 → 重启 DSH；
- 如用户还要装一次验证，技能包可用 `node scripts/test-provider.mjs --package <已安装包目录或 https 地址> --commit <sha>`；
  `test-provider.mjs` 只适用于技能提供方，纯工具插件（如 `dsh-browser`）不适用。

## 2. 更新插件

### 2.1 先判定改动属于哪一类

| 场景 | 插件仓库要做什么 | 清单要改什么 | 命令 |
|---|---|---|---|
| 改技能正文 / 新增或删除技能 / 换包内图标 | 升 `package.json` 的 `version` 并 push | 技能有增删时同步改 `description` 的技能清单 | `update` |
| 改插件仓库 `locale` 的 `meta.title` / `meta.description`（没有 `locale/` 时改 `package.json` 的 `name` / `description`） | 升 `version` 并 push；`name` 变了还要同步 patch 与 `lib/index.js` | **按仓库新值改清单的 `title` / `description`**（`name` 变则按 2.4 改名处理）；`dsh-browser` 例外按人工文案维护 | `update` |
| 只改市场卡片文案、分类、关键词 | 无 | 改 `title` / `description` / `metadata`（`title` / `description` 仍须与仓库 `locale` 一致，`dsh-browser` 例外） | `update --no-inspect` |
| 换市场展示图标 | 无 | 换 `icons/` 文件（同名可不动清单） | `update --no-inspect` |
| 回滚到旧版本 | 无 | 把 `ref` 改成旧提交的 40 位 SHA | `update` |
| 换仓库地址 | 无 | 改 `repository.url`（`name` 通常不变） | `update` |
| 插件包改名 | 同改 `package.json` / patch / `lib/index.js` 的 `name` | 删旧条目 + 加新条目 | `update` |
| 下线插件 | 无 | 删除该条目 | `update` |

版本号规则：只修内容 → 修订号；新增技能 → 次版本号；删技能 / 改包名 / 破坏性变更 → 主版本号。
**同一版本号不能重复发布**（校验器会拦），内容有变就必须升版本。

### 2.2 标准发版（最常见）

1. 插件仓库：改内容 → 升 `package.json` 的 `version` → `git push`（推送前先征得用户同意）；
2. 本仓库：读该提交的 `locale/{zh,en}.json`（**没有 `locale/` 才读 `package.json`**；`dsh-browser` 保持人工卡片文案），
   把清单的 `title` / `description` 对齐（`description` 再对照 `skills/` 补齐或删减技能清单，见 1.7；技能包才有）；
3. 本仓库：`node scripts/update.mjs`；
4. 读输出判断结果：

| 输出 | 含义 | 处理 |
|---|---|---|
| `✔ <name>@x.y.z ← main <sha>（versions 共 N 条）` | 新版本已进 `versions` 头部，旧条目保留 | 继续 |
| `= <name>@x.y.z 已是最新` | `ref` 指向的提交没变 | 用户可能没 push，或版本没升；回头确认 |
| `↺ <name>@x.y.z 移回 versions 头部` | `ref` 指回了旧提交 | 回滚生效，确认是否符合预期 |
| `index.json 无需改动` | 清单与远端都没变化 | 若预期有新版本，检查上两行 |

5. `validate` 通过后提交并推送本仓库；GitHub Actions 部署到 Pages 后告诉用户：
   DSH 刷新索引源 → **先卸载再安装**（市场不支持原地升级）→ 重启 DSH，
   新技能正文才会在会话里生效。

### 2.3 回滚

把该插件的 `ref` 从 `main` 改成**旧提交的 40 位 SHA**（旧提交记在 `index.json` 的 `versions` 里），然后 `update`。
脚本会识别「这个提交已在 `versions` 中」，把它移回数组头部（当前发布版本），不新增条目。

不要手动挪 `index.json` 的条目顺序，也不要把 `ref` 写成短 SHA 或版本号。

### 2.4 改名 / 换仓库 / 下线

- **改名**（`name` 变了）：等于换了一个包。删旧条目、加新条目；`index.json` 里旧包的 `versions`
  历史会随旧条目一起消失，确认无误再操作。
- **换仓库地址**：只改 `repository.url`；新地址上必须有同样的骨架，且 `package.json` 的 `name` 建议保持一致。
  新地址同样要先按 1.1 归一化成 https、确认匿名可读并试连通。
- **下线**：删除清单条目 → `update` 会打印「清单里没有这些插件，索引同步删除」。
  这是唯一会丢历史版本的操作，需要回滚能力时先备份 `index.json`。

## 3. 收尾核对清单

每次改完都要过一遍：

- [ ] `market-list.json` 里没有 `versions`，字段拼写与 1.7 一致；
- [ ] `repository.url` 是公开可读的 https，且 `git ls-remote --heads <url>` 能匿名通；
- [ ] `node scripts/update.mjs` 三步全绿（校验器缺失时输出「内置降级检查」属正常）；
- [ ] `index.json` 里该插件 `versions[0]` 是预期的版本与 40 位提交；
- [ ] 旧的 `versions` 条目仍在（除非是下线）；
- [ ] `icon` 指向的文件真实存在（这条只报警告，不中断，必须自己确认）；
- [ ] 清单的 `title` / `description` 与该提交 `locale/{zh,en}.json` 的 `meta.title` / `meta.description` 对得上（没有 `locale/` 时才比 `package.json`；`dsh-browser` 沿用人工文案）；
- [ ] `name` 与 `package.json` 的 `name` 一致；`title` 与 `description` 摘自同一份 `locale`，中文对 `zh.json`、英文对 `en.json`；
- [ ] `description` 里的技能清单与该提交 `skills/` 下的目录名逐一对得上（技能包；纯工具插件写明不含技能）；
- [ ] `category` / `labels` 都在顶层 `metadata` 里有声明；
- [ ] 已 push 到 `main`，GitHub Actions 的「Deploy market index to GitHub Pages」成功；
- [ ] 明确告诉用户：如已推送，等 Pages 部署完成后在 DSH 加/刷新索引源、卸载重装、重启 DSH。

## 4. 排错

| 报错 / 现象 | 原因 | 处理 |
|---|---|---|
| `读不到 <sha> 下的 package.json（提交还没 push？或 git 拉取失败）` | 提交不在远端 / 地址错 / 子目录写错 / 镜像拉不到 | 确认已 push、`repository.directory` 正确与地址；删 `.cache/repos` 后重跑 |
| `提交 <sha> 在 <url> 的远端读不到` | 同上 | 同上 |
| `<repo> 上没有 ref「x」，退回默认分支 HEAD` | `ref` 写错 | 与用户确认分支 / tag 名 |
| `打包骨架：缺失` 但确认仓库里有包 | `repository.directory` 没写或写错（包在子目录时） | 补/改清单的 `repository.directory`，再跑 `inspect-repo` |
| `package.json 的 version 不是精确 SemVer：…` | 插件仓库写了 `^1.0.2`、`1.0` 之类 | 改成精确版本号并重新 push |
| `market-list.json: plugins[N].repository.url 必须是非空字符串` | 清单缺字段或层级写错 | 按 1.7 修正（`repository` 是对象） |
| `仓库地址必须是 https：…` | 把 `git@` / `http://` 地址抄进了清单 | 按 1.1 归一化成 https |
| `❌ 索引被拒绝：$.plugins[0].metadata.labels[0] references undeclared id "xx"` | 用了未声明的 category / label | 在顶层 `metadata` 补声明 |
| `❌ 索引被拒绝：….source.commit must be a lowercase 40-hex-digit commit SHA` | 有人手改过 `index.json` | 重跑 `update` 重新生成，不要修 JSON |
| `⚠️ <name>: 图标文件不存在 icons/x.svg`（不中断） | 图标没放进 `icons/` | 补文件，否则卡片无图标 |
| `⚠️ 没找到 DSH 自带校验器，改用内置等价检查` | 本机/CI 没装（或找不到）DSH 校验器 | 正常，规则等价，可继续 |
| `找不到清单：…market-list.json` | 不在仓库根执行，或路径写错 | 回到仓库根，或用 `--list` 指定 |
| `缺少 --package：…` | 跑 `test-provider.mjs` 没传包目录 | 加 `--package <本地目录或 https 地址>` |
| `test-provider.mjs` 报 `apply() 应注册 … 个提供方` | 该包不是技能提供方（例如 `dsh-browser` 是纯工具插件） | 正常；该脚本只用于技能组合包 |
| GitHub Actions 的 deploy 步骤失败（Get Pages site failed 等） | 仓库 Pages 未启用，或 Source 不是 GitHub Actions | 在仓库 Settings → Pages 把 Source 设为 GitHub Actions，然后重新运行 workflow |

## 5. 不要做

- 不要把 `versions` 写进 `market-list.json`，也不要手改 `index.json`；
- 不要把 `git@…` / `ssh://…` / `http://…` 地址写进清单（DSH 只认 https）；
- 不要登记私有仓库或需要认证才能读取的地址（公开市场装不上）；
- 不要删除 `index.json` 里的历史版本条目（下线除外，且需先备份）；
- 不要擅自执行 `git push` / `pnpm add` 之类需要凭据或改环境的命令；用户明确要求时再执行，并把结果交代清楚；
- 不要在插件仓库 `package.json` 里加 `"private": true` 或第三方依赖（安装环境可能取不到 registry）；
- 不要为「让骨架跑通」去改 `skills/` 里的技能正文；
- 不要用外链图标或跨源 http 图标；
- 不要在本仓库里新建或维护骨架模板——骨架差异落在插件仓库里，可按 1.4 生成或手工补齐。
