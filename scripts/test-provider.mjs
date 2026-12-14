#!/usr/bin/env node
/**
 * 用假 ctx 直测组合包里的技能提供方：不开 DSH 也能确认「装好后技能能不能列出来、正文读不读得到」。
 *
 *   node scripts/test-provider.mjs --package ./node_modules/<包名>
 *   node scripts/test-provider.mjs --package ../<本地克隆目录>
 *   node scripts/test-provider.mjs --package https://gitee.com/...  --commit <sha>   # 先浅克隆到临时目录
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const options = parseArgs(process.argv.slice(2))
const scratch = []

try {
  const target = resolvePackage()
  const registrations = []
  const ctx = {
    logger: { warn: (message) => console.warn(`  [warn] ${message}`) },
    skills: {
      registerProvider: (create) => {
        registrations.push(create({ signal: new AbortController().signal, invalidate: () => {} }))
      },
    },
  }
  const plugin = await import(pathToFileURL(join(target, 'lib', 'index.js')).href)
  plugin.apply(ctx, {})
  if (registrations.length !== 1) throw new Error(`apply() 应注册 1 个提供方，实际 ${registrations.length}`)
  const provider = registrations[0]
  const candidates = await provider.list({ cwd: target })
  if (candidates.length === 0) throw new Error('list() 没有返回任何技能')
  console.log(`包：${target}`)
  console.log(`提供方：${provider.name}，发现 ${candidates.length} 个技能\n`)
  for (const candidate of candidates) {
    const definition = await provider.get(candidate, {})
    if (definition === undefined) throw new Error(`${candidate.name}: get() 返回 undefined`)
    if (typeof definition.content !== 'string' || definition.content.trim() === '') throw new Error(`${candidate.name}: 正文为空`)
    console.log(`─ ${candidate.name}`)
    console.log(`  description : ${candidate.description.slice(0, 70)}${candidate.description.length > 70 ? '…' : ''}`)
    console.log(`  invocation  : model=${candidate.invocation.modelInvocable} user=${candidate.invocation.userInvocable}`)
    console.log(`  resourceBase: ${definition.resourceBase.path}`)
    console.log(`  正文        : ${definition.content.length} 字符`)
  }
  console.log('\n✅ 提供方行为符合 ctx.skills 提供方约定')
} finally {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true })
}

/** 决定测哪个包目录：显式 --package（本地目录或 https 地址，远端会先浅克隆）。 */
function resolvePackage() {
  if (options.package === undefined) {
    throw new Error('缺少 --package：请指定已安装的包目录、本地克隆目录或 https git 地址')
  }
  if (/^https:/u.test(options.package)) {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-market-provider-'))
    scratch.push(dir)
    const ref = options.commit ?? 'main'
    execFileSync('git', ['clone', '--quiet', '--depth', '1', '--branch', ref, options.package, dir], { stdio: 'inherit' })
    return dir
  }
  const candidate = resolve(projectRoot, options.package)
  if (!existsSync(join(candidate, 'lib', 'index.js'))) {
    throw new Error(`找不到 ${join(candidate, 'lib', 'index.js')}：先用 dsh-plugin-creator 或其它方式初始化组合包骨架，或用 --package 指定已安装的包目录`)
  }
  return candidate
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
