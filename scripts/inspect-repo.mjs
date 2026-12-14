#!/usr/bin/env node
/**
 * 看一眼 market-list.json 里每个插件指向的仓库到底长什么样：
 * 提交、有没有打包骨架、能不能装、里面有哪些技能。
 *
 * 清单不在时退回 index.json（它由 build-index.mjs 生成，字段同源）。
 * 数据全来自 `.cache/repos` 的本地 bare 镜像（git 通道），**不调任何托管平台 API**，
 * 所以跑多少遍都不会被限流：首次镜像一个仓库，之后只拉增量，同一提交重复跑 0 网络。
 *
 *   node scripts/inspect-repo.mjs
 *   node scripts/inspect-repo.mjs --list market-list.json
 *   node scripts/inspect-repo.mjs --repo https://gitee.com/xiechen121/all-agent-one-browser --ref main
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { commitTime, inspectBundle, resolveCommit, splitRepo } from './lib/remote-repo.mjs'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const options = parseArgs(process.argv.slice(2))

const targets = options.repo === undefined ? indexPlugins() : [{ name: options.name ?? 'inline', source: { repo: options.repo, ref: options.ref ?? 'main', bundlePath: '.' } }]

for (const plugin of targets) {
  const { repo, ref = 'main', bundlePath = '.' } = plugin.source
  const { canonical } = splitRepo(repo)
  console.log(`\n=== ${plugin.name} ===`)
  console.log(`仓库：${canonical}`)
  const commit = resolveCommit(repo, ref)
  console.log(`ref ${ref} → 提交 ${commit}`)
  const seconds = commitTime(repo, commit)
  if (seconds !== undefined) console.log(`提交时间：${new Date(seconds * 1000).toISOString()}`)
  if (bundlePath !== '.') console.log(`打包目录：${bundlePath}（pnpm 只装这个子目录）`)

  const report = inspectBundle(repo, commit, bundlePath)
  if (report.packageJson === undefined) {
    console.log('打包骨架：缺失')
  } else {
    console.log(`打包骨架：有（${report.packageJson.name}@${report.packageJson.version}，patch=${JSON.stringify(report.bundlePatch)}）`)
  }
  if (report.skills.length === 0) console.log('技能：无（纯工具插件可忽略）')
  else {
    console.log(`技能：${report.skills.length} 个`)
    for (const skill of report.skills) {
      console.log(`  - ${skill.name}${skill.valid ? '' : '（frontmatter 不完整，会被跳过）'}`)
      console.log(`      ${skill.path}`)
      if (skill.description !== '') console.log(`      ${skill.description.slice(0, 100)}${skill.description.length > 100 ? '…' : ''}`)
    }
  }
  for (const warning of report.warnings) console.log(`⚠️  ${warning}`)
}

/** 把清单（market-list.json，缺省退回 index.json）里的插件转成「仓库 + ref」探测目标。 */
function indexPlugins() {
  const primary = resolve(projectRoot, options.list ?? 'market-list.json')
  const fallback = resolve(projectRoot, 'index.json')
  const file = existsSync(primary) ? primary : fallback
  if (!existsSync(file)) throw new Error(`找不到 ${relative(projectRoot, primary)}，也没有 index.json（先跑 node scripts/build-index.mjs）`)
  const list = JSON.parse(readFileSync(file, 'utf8'))
  if (!Array.isArray(list.plugins)) throw new Error(`${relative(projectRoot, file)} 里没有 plugins`)
  return list.plugins.map((plugin) => {
    const repo = plugin.repository?.url
    if (repo === undefined) throw new Error(`${plugin.name}: 缺少 repository.url`)
    return {
      name: plugin.name,
      source: { repo, ref: plugin.ref ?? 'main', bundlePath: plugin.repository?.directory ?? '.' },
    }
  })
}

/** 解析 `--key value`。 */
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
