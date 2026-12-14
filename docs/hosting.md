# 索引托管

索引是一份 UTF-8 JSON，DSH 用进程内 `fetch` 读它。满足下面几条就行，放哪儿都可以：

| 要求 | 值 | 说明 |
|---|---|---|
| 状态码 | 2xx，**不经过重定向** | DSH 明确拒绝 302/301 |
| 体积 | ≤ 128 MiB | 超出直接失败 |
| 耗时 | ≤ 15 s（含响应体） | `fetchTimeoutMs` 默认 15000 |
| 编码 | UTF-8 JSON | 解析后逐条校验 |
| 图标 | 与索引同源相对路径 / https / base64 内联 | 跨源 http 图标会被拒 |

## 当前方案：GitHub Pages + GitHub Actions

本仓库的索引发布在：

<https://neilchenxie.github.io/chen-dsh-marketplace/index.json>

仓库是公开的；`.github/workflows/pages.yml` 在每次 push 到 `main`（或手动触发）时：

1. 跑 `node scripts/validate-index.mjs` 校验 `index.json`；
2. 只把 `index.json` 和 `icons/` 放进 `_site/`；
3. 用 GitHub Pages 官方 Actions 上传并部署 `_site/`。

线上只暴露索引与图标，不暴露脚本、文档和 `.cache`。

首次启用（或换了仓库后）需要做一次设置：

- 仓库 `Settings → Pages → Build and deployment → Source` 选 **GitHub Actions**；
- 或者用 API 设置：`gh api --method POST repos/<owner>/<repo>/pages -f build_type=workflow`；
- 推送后到 Actions 页确认 `Deploy market index to GitHub Pages` 成功。

改完索引要提交并 push 才会更新线上；GitHub Actions 失败时 Pages 保持上一次成功的版本。

## 其他静态托管

任何满足上表要求的静态托管都可以用（Cloudflare Pages / Vercel / 自建 nginx 等），
只要把仓库根的 `index.json` 与 `icons/` 原样发布出去即可：

```nginx
server {
  listen 8088;
  root /srv/chen-dsh-marketplace;
  location = /index.json { add_header Cache-Control "no-store"; }
}
```

索引 URL 即 `http://<host>:8088/index.json`。http 也能被 DSH 读取；公开托管优先用 HTTPS。
如果平台带 SPA 兜底（未命中路径返回 HTML），要确认 `index.json` 返回的是它自己、
且 `Content-Type` 为 JSON——否则 DSH 会报索引无效。

## 为什么不能用 Gitee raw

实测 Gitee 的 `/raw/...` 对无 Cookie 请求会返回 **302**，DSH 不跟随重定向，
所以 **Gitee raw 不能当索引源**。Gitee 的 git 通道没问题（`git ls-remote` / `clone` 可匿名通），
插件包就装在那边；索引本身放在 GitHub Pages。

## 临时 / 本地验证

```bash
node scripts/serve-index.mjs              # http://127.0.0.1:8790/index.json
node scripts/serve-index.mjs --port 9000 --host 0.0.0.0
```

只在「加索引源 / 刷新索引」时被访问；装包走插件仓库的 git，所以它不需要常驻。
本机 8787 若被别的 npm 源占用，这里默认用 8790 避免冲突。

## 缓存与刷新

- DSH 对索引缓存 **10 分钟**：改完 `index.json` 并部署后要么等，要么在「发现 → 管理索引源…」里刷新；
- 索引内容变了不影响已装版本；升级要**先卸载再安装**（市场不支持原地升级）；
- 安装来源是索引里的 git 提交，插件仓库本身要公开可匿名读取。
