#!/usr/bin/env node
/**
 * 用 DSH 自带的索引校验器预检仓库根的 index.json。
 *
 *   node scripts/validate-index.mjs --index-url https://neilchenxie.github.io/chen-dsh-marketplace/index.json
 *
 * 校验器来自 DSH 运行时（@deepseek-ai/dsh-plugin-market-index），自动在
 * $DSH_HOME/profiles/*\/node_modules 里找；找不到时退回等价的内置检查并明确提示。
 * 平时不必跑——新增插件或手改 index.json 结构后跑一次即可。
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const options = parseArgs(process.argv.slice(2))

if (options.help !== undefined) {
  console.log('用法：node scripts/validate-index.mjs [--index index.json] [--index-url <索引 URL>] [--validator <lib/index.js>]')
  process.exit(0)
}

const indexFile = resolve(projectRoot, options.index ?? 'index.json')
const indexUrl = options['index-url'] ?? 'http://127.0.0.1:8790/index.json'
if (!existsSync(indexFile)) {
  console.error(`找不到索引：${indexFile}`)
  process.exit(2)
}

const document = JSON.parse(readFileSync(indexFile, 'utf8'))
const validator = await loadValidator(options.validator)

try {
  const parsed = validator.parseMarketIndex(document, indexUrl)
  console.log(`✅ 索引通过校验（${validator.source}）`)
  console.log(`   市场：${text(parsed.title)}`)
  for (const plugin of parsed.plugins) {
    console.log(`   ├─ ${plugin.name}（${text(plugin.title)}）`)
    for (const version of plugin.versions) {
      const { spec, registry } = validator.marketInstallTarget(plugin.name, version)
      console.log(`   │   ${version.version}  ${version.source.type}${version.engines.dsh === undefined ? '' : ` · engines.dsh ${version.engines.dsh}`}`)
      console.log(`   │     install: ${spec}${registry === undefined ? '' : `  (registry ${registry})`}`)
      console.log(`   │     published: ${new Date(version.publishTimestamp * 1000).toISOString()}`)
    }
  }
  process.exit(0)
} catch (error) {
  if (error?.name === 'MarketIndexError') {
    console.error(`❌ 索引被拒绝：${error.path} ${error.reason}`)
    process.exit(1)
  }
  throw error
}

async function loadValidator(explicitPath) {
  const candidate = explicitPath ?? findInstalledValidator()
  if (candidate !== undefined) {
    const module = await import(pathToFileURL(candidate).href)
    return { ...module, source: `DSH 校验器 ${candidate}` }
  }
  console.warn('⚠️  没找到 DSH 自带校验器，改用内置等价检查')
  return { ...(await import('./lib/fallback-validator.mjs')), source: '内置降级检查' }
}

function findInstalledValidator() {
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  const profiles = join(home, 'profiles')
  if (!existsSync(profiles)) return undefined
  const roots = [join(profiles, 'node_modules')]
  for (const entry of readdirSync(profiles, { withFileTypes: true })) {
    if (entry.isDirectory()) roots.push(join(profiles, entry.name, 'node_modules'))
  }
  for (const root of roots) {
    const path = join(root, '@deepseek-ai', 'dsh-plugin-market-index', 'lib', 'index.js')
    if (existsSync(path)) return path
  }
  return undefined
}

function text(value) {
  return typeof value === 'string' ? value : (value.zh ?? value.en)
}

function parseArgs(argv) {
  const result = {}
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (!arg.startsWith('--')) continue
    const key = arg.slice(2)
    if (key === 'help') {
      result[key] = true
      continue
    }
    const value = argv[index + 1]
    if (value === undefined || value.startsWith('--')) throw new Error(`参数 --${key} 缺少取值`)
    result[key] = value
    index += 1
  }
  return result
}
