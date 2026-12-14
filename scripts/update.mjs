#!/usr/bin/env node
/**
 * 一条命令走完「看仓库 → 生成索引 → 校验索引」。
 *
 *   node scripts/update.mjs
 *   node scripts/update.mjs --index-url http://127.0.0.1:8790/index.json
 *   node scripts/update.mjs --no-inspect      # 只生成 + 校验
 *   node scripts/update.mjs --no-validate     # 只探测 + 生成
 *   node scripts/update.mjs --list market-list.json --index index.json
 *
 * 依次执行 scripts/inspect-repo.mjs、build-index.mjs、validate-index.mjs：
 *   1. inspect  读清单里每个仓库的提交、骨架、技能，把问题先摊开；
 *   2. build    读 market-list.json 生成 index.json（同步 versions）；
 *   3. validate 用 DSH 自带校验器预检，坏结构当场拦住。
 * 任一步失败立即停止，并指出是哪一步。
 */
import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const options = parseArgs(process.argv.slice(2))

if (options.help === true) {
  console.log('用法：node scripts/update.mjs [--list market-list.json] [--index index.json] [--index-url <索引 URL>] [--validator <lib/index.js>] [--no-inspect] [--no-validate]')
  process.exit(0)
}

const steps = [
  { script: 'inspect-repo.mjs', label: '检查仓库', skip: options['no-inspect'] === true, args: pass(['list']) },
  { script: 'build-index.mjs', label: '生成 index.json', skip: false, args: pass(['list', 'index']) },
  { script: 'validate-index.mjs', label: '校验索引', skip: options['no-validate'] === true, args: pass(['index', 'index-url', 'validator']) },
]

for (const step of steps) {
  if (step.skip) {
    console.log(`\n—— 跳过${step.label}（${step.script}）`)
    continue
  }
  console.log(`\n—— ${step.label}（${step.script}）`)
  const result = spawnSync(process.execPath, [resolve(projectRoot, 'scripts', step.script), ...step.args], {
    cwd: projectRoot,
    stdio: 'inherit',
  })
  if (result.error !== undefined) throw result.error
  if (result.status !== 0) {
    console.error(`\n✖ ${step.label}失败（${result.status === null ? result.signal : `退出码 ${result.status}`}），已停止`)
    process.exit(result.status ?? 1)
  }
}

console.log('\n✅ 全部完成：index.json 已是最新')
console.log('   本地预览：node scripts/serve-index.mjs，或把 index.json 与 icons/ 推到托管目录')

/** 只透传下游脚本认识的参数。 */
function pass(keys) {
  const args = []
  for (const key of keys) {
    if (options[key] !== undefined) args.push(`--${key}`, options[key])
  }
  return args
}

/** 解析 `--key value` / `--flag`。 */
function parseArgs(argv) {
  const result = {}
  const flags = new Set(['help', 'no-inspect', 'no-validate'])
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
