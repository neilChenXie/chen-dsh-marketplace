#!/usr/bin/env node
/**
 * market-list.json（人工维护的清单）→ index.json（DSH 索引，格式 1）。
 *
 *   node scripts/build-index.mjs
 *   node scripts/build-index.mjs --list market-list.json --index index.json
 *
 * 清单里只写「展示字段 + 仓库 + ref」，本脚本负责：
 *   - 把 ref 解析成 40 位提交（git ls-remote，读 `.cache/repos` 的本地镜像，不调托管平台 API）；
 *   - 从远端 package.json 取 version 与提交时间，写进 versions；
 *   - 保留 index.json 里已有的历史版本（回滚用），同一版本号重新发布则替换那一条；
 *   - 清单里删掉的插件，索引里一并删除——index.json 完全由清单生成，不要手改。
 *
 * 内容没有变化时不写文件（`update.mjs` 因此不会空跑出 diff）。
 *
 * 读文件走 `.cache/repos` 的本地 bare 镜像，所以重复跑不会被限流。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { formatJson } from './lib/compact-json.mjs'
import { commitTime, resolveCommit, splitRepo, tryReadFile } from './lib/remote-repo.mjs'

/** 精确 SemVer（含预发布与构建元数据）。 */
const SEMVER =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?$/u

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const options = parseArgs(process.argv.slice(2))

if (options.help === true) {
  console.log('用法：node scripts/build-index.mjs [--list market-list.json] [--index index.json]')
  process.exit(0)
}

const listFile = resolve(projectRoot, options.list ?? 'market-list.json')
const indexFile = resolve(projectRoot, options.index ?? 'index.json')
const listLabel = relative(projectRoot, listFile) || listFile
const indexLabel = relative(projectRoot, indexFile) || indexFile

if (!existsSync(listFile)) throw new Error(`找不到清单：${listFile}`)
const list = readJson(listFile, listLabel)
if (!Array.isArray(list.plugins) || list.plugins.length === 0) throw new Error(`${listLabel} 里没有 plugins`)
if (list.title === undefined) throw new Error(`${listLabel} 缺少 title`)

const previousText = existsSync(indexFile) ? readFileSync(indexFile, 'utf8') : undefined
const previous = previousText === undefined ? undefined : JSON.parse(previousText)

/** 上一份索引里的版本历史：插件名 → versions（清单不写版本号，历史只在索引里）。 */
const history = new Map()
for (const plugin of previous?.plugins ?? []) {
  if (typeof plugin?.name === 'string' && Array.isArray(plugin.versions)) history.set(plugin.name, plugin.versions)
}

const plugins = []
const warnings = []
const names = new Set()

for (const [position, entry] of list.plugins.entries()) {
  const at = `plugins[${position}]`
  const plugin = buildPlugin(entry, at)
  if (names.has(plugin.plugin.name)) throw new Error(`${listLabel}: ${at}.name 重复：${plugin.plugin.name}`)
  names.add(plugin.plugin.name)
  plugins.push(plugin.plugin)
  warnings.push(...plugin.warnings)
}

const index = {
  format: 1,
  title: list.title,
  ...(list.description === undefined ? {} : { description: list.description }),
  metadata: {
    categories: list.metadata?.categories ?? {},
    labels: list.metadata?.labels ?? {},
    ...(list.metadata?.sortKeys === undefined ? {} : { sortKeys: list.metadata.sortKeys }),
  },
  plugins,
}

const dropped = [...history.keys()].filter((name) => !names.has(name))
if (dropped.length > 0) console.log(`\n清单里没有这些插件，索引同步删除：${dropped.join('、')}`)

if (warnings.length > 0) {
  console.log('')
  for (const warning of warnings) console.warn(`⚠️  ${warning}`)
}

const text = formatJson(index)
if (text === previousText) {
  console.log(`\n${indexLabel} 无需改动`)
} else {
  writeFileSync(indexFile, text, 'utf8')
  console.log(`\n已写入 ${indexLabel}`)
}

/** 把一个清单条目转成索引插件，并解析出版本。 */
function buildPlugin(entry, at) {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`${listLabel}: ${at} 必须是对象`)
  const warnings = []
  const name = requireText(entry.name, `${at}.name`)
  const url = requireText(entry.repository?.url, `${at}.repository.url`)
  const ref = entry.ref === undefined ? 'main' : requireText(entry.ref, `${at}.ref`)
  const directory = entry.repository?.directory === undefined ? undefined : requireText(entry.repository.directory, `${at}.repository.directory`)

  let canonical
  try {
    canonical = splitRepo(url).canonical
  } catch (error) {
    throw new Error(`${name}: ${error.message}`)
  }

  const commit = resolveCommit(url, ref)
  const versions = [...(history.get(name) ?? [])]
  const known = versions.find((version) => version?.source?.commit === commit)

  if (known !== undefined) {
    // versions 头部 = 当前发布；ref 指回旧提交时把那条移回头部，这才是「回滚」。
    const position = versions.indexOf(known)
    if (position > 0) {
      versions.splice(position, 1)
      versions.unshift(known)
      console.log(`↺ ${name}@${known.version} 移回 versions 头部（${ref} → ${commit.slice(0, 8)}，回滚）`)
    } else {
      console.log(`= ${name}@${known.version} 已是最新（${ref} → ${commit.slice(0, 8)}）`)
    }
  } else {
    const manifestPath = directory === undefined ? 'package.json' : `${directory}/package.json`
    const manifestText = tryReadFile(url, commit, manifestPath)
    if (manifestText === undefined) {
      throw new Error(`${name}: 读不到 ${commit.slice(0, 8)} 下的 ${manifestPath}（提交还没 push？或 git 拉取失败）`)
    }
    let version
    try {
      version = JSON.parse(manifestText).version
    } catch (error) {
      throw new Error(`${name}: ${manifestPath} 不是合法 JSON：${error.message}`)
    }
    if (typeof version !== 'string' || !SEMVER.test(version)) {
      throw new Error(`${name}: ${manifestPath} 的 version 不是精确 SemVer：${JSON.stringify(version)}`)
    }
    const kept = versions.filter((entry) => entry?.version !== version)
    kept.unshift({
      version,
      publishTimestamp: commitTime(url, commit) ?? Math.floor(Date.now() / 1000),
      source: {
        type: 'git',
        url: canonical,
        commit,
        ...(directory === undefined ? {} : { path: directory }),
      },
      engines: versions[0]?.engines ?? {},
    })
    versions.splice(0, versions.length, ...kept)
    console.log(`✔ ${name}@${version} ← ${ref} ${commit.slice(0, 8)}（versions 共 ${kept.length} 条）`)
  }

  const icon = entry.icon
  if (typeof icon === 'string' && !icon.startsWith('data:') && !/^[a-z]+:\/\//iu.test(icon) && !existsSync(resolve(projectRoot, icon))) {
    warnings.push(`${name}: 图标文件不存在 ${icon}`)
  }

  return {
    warnings,
    plugin: {
      name,
      ...pick(entry, ['title', 'description']),
      ...(icon === undefined ? {} : { icon }),
      ...pick(entry, ['author', 'homepage']),
      repository: { url: canonical, ...(directory === undefined ? {} : { directory }) },
      ref,
      metadata: entry.metadata ?? {},
      versions,
    },
  }
}

/** 只复制清单里出现过的字段，保持索引字段顺序稳定。 */
function pick(source, keys) {
  const result = {}
  for (const key of keys) {
    const value = source[key]
    if (value !== undefined && !(typeof value === 'string' && value.trim() === '')) result[key] = value
  }
  return result
}

/** 必填字符串字段，报错时带上 JSON 路径。 */
function requireText(value, at) {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${listLabel}: ${at} 必须是非空字符串`)
  return value
}

function readJson(file, label) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    throw new Error(`${label} 不是合法 JSON：${error.message}`)
  }
}

/** 解析 `--key value` / `--flag`。 */
function parseArgs(argv) {
  const result = {}
  const flags = new Set(['help'])
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (!arg.startsWith('--')) continue
    const key = arg.slice(2)
    if (flags.has(key)) {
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
