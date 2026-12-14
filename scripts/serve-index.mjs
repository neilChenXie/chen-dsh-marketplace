#!/usr/bin/env node
/**
 * 本地托管索引，用来先把「加索引源 → 安装」跑通。
 *
 *   node scripts/serve-index.mjs            # http://127.0.0.1:8790/index.json
 *   node scripts/serve-index.mjs --port 9000 --host 0.0.0.0
 *
 * 只暴露两个东西：仓库根的 index.json 与 icons/。装包时 DSH 会用索引里的 git 源去各插件仓库，
 * 所以本服务只在「加索引源」和「刷新索引」时被访问。
 */
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const options = parseArgs(process.argv.slice(2))
const host = options.host ?? '127.0.0.1'
const port = Number(options.port ?? 8790)

const server = createServer((request, response) => {
  const origin = `http://${request.headers.host ?? `${host}:${port}`}`
  const path = decodeURIComponent(new URL(request.url ?? '/', origin).pathname)
  if (path === '/' ) {
    const body = Buffer.from(`<!doctype html><meta charset="utf-8"><title>晨的 DSH 插件市场</title>
<body style="font:14px/1.6 system-ui;max-width:760px;margin:40px auto;padding:0 16px">
<h1>晨的 DSH 插件市场（chen-dsh-marketplace）</h1>
<p>清单驱动的市场索引托管。把下面这个地址加到 DSH「发现 → 添加索引源」：</p>
<p><code>${origin}/index.json</code></p>
<ul><li><a href="/index.json">index.json</a></li></ul>
</body>`, 'utf8')
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-length': body.length })
    return response.end(body)
  }
  const relative = path.replace(/^([/\\])+/u, '').replace(/\\/gu, '/')
  const allowed = relative === 'index.json' || relative.startsWith('icons/')
  const file = resolve(projectRoot, relative)
  const inside = file === projectRoot || file.startsWith(projectRoot + sep)
  if (!allowed || !inside || !existsSync(file) || !statSync(file).isFile()) {
    const body = Buffer.from(`404 ${path}\n（只托管 index.json 与 icons/；index.json 由 node scripts/build-index.mjs 从 market-list.json 生成）\n`, 'utf8')
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'content-length': body.length })
    return response.end(body)
  }
  response.writeHead(200, { 'content-type': contentType(file), 'content-length': statSync(file).size, 'cache-control': 'no-store' })
  createReadStream(file).pipe(response)
})

server.listen(port, host, () => {
  console.log(`索引托管已启动：http://${host}:${port}/index.json`)
  console.log('（DSH 安装包时走索引里的 git 源，不需要本服务常驻；它只在读/刷新索引时被访问）')
})

function contentType(file) {
  switch (extname(file).toLowerCase()) {
    case '.json':
      return 'application/json; charset=utf-8'
    case '.svg':
      return 'image/svg+xml'
    case '.png':
      return 'image/png'
    default:
      return 'application/octet-stream'
  }
}

function parseArgs(argv) {
  const result = {}
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (!arg.startsWith('--')) continue
    const key = arg.slice(2)
    const value = argv[index + 1]
    if (value === undefined || value.startsWith('--')) throw new Error(`参数 --${key} 缺少取值`)
    result[key] = value
    index += 1
  }
  return result
}
