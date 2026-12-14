/**
 * 与远端 git 仓库打交道的只读工具：解析提交、列文件、读内容、看骨架。
 *
 * 一条硬规则：**不调托管平台的 REST API**。
 *   - API 有配额（Gitee 未授权、GitLab 未认证都很低），而看一个插件要「提交信息 +
 *     文件树 + 每个技能的 SKILL.md + package.json」，插件一多就被限流甚至临时封禁，
 *     这也是以前 403 被误判成「提交不在远端」的根源；
 *   - 这些数据 git 通道本来就有，git 协议不计入 API 配额，而且对 https 托管的
 *     Gitee / GitLab / GitHub 完全一致。
 *
 * 实现：每个仓库在 `.cache/repos/` 下留一份 bare 镜像。首次 ls-remote + clone，
 * 之后只按提交做增量 fetch；所有读操作走本地对象库（ls-tree / cat-file），
 * 同一提交重复跑是 0 次网络请求。
 *
 * 缓存目录可用 DSH_MARKET_REPO_CACHE 覆盖，删掉 `.cache/repos` 即清空缓存。
 *
 * @module scripts/lib/remote-repo
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 镜像缓存根目录（DSH_MARKET_REPO_CACHE 可覆盖）。 */
const cacheRoot = process.env.DSH_MARKET_REPO_CACHE ?? resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '.cache', 'repos')

/** 本进程内已确认「本地有这个提交」的镜像，省掉重复的 cat-file 探测。 */
const readyCommits = new Set()

/** 本进程内每个仓库的远端 ref 表，多个插件指向同一仓库时只 ls-remote 一次。 */
const remoteRefs = new Map()

/** 提交号 → 能拉到它的 ref（由 resolveCommit 顺手记下，省掉按 SHA 试探拉取）。 */
const refsByCommit = new Map()

/** 跑一个 git 命令返回 stdout；allowFailure 为真时失败返回 undefined。 */
function git(args, { allowFailure = false } = {}) {
  try {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024 })
  } catch (error) {
    if (allowFailure) return undefined
    const stderr = typeof error.stderr === 'string' ? error.stderr.trim() : ''
    throw new Error(`git ${args[0]} 失败：${stderr === '' ? error.message : stderr}`)
  }
}

/**
 * 从仓库地址拆出 host / 命名空间，兼容带不带 .git、带不带结尾斜杠，也兼容 GitLab 的子组
 * （`/group/sub/repo` 这种多段路径以前会被截成两段）。
 */
export function splitRepo(repoUrl) {
  const url = new URL(repoUrl)
  if (url.protocol !== 'https:') throw new Error(`仓库地址必须是 https：${repoUrl}`)
  const parts = url.pathname.replace(/\.git$/u, '').replace(/\/+$/u, '').split('/').filter(Boolean)
  if (parts.length < 2) throw new Error(`仓库地址至少要 /owner/repo 两段：${repoUrl}`)
  return {
    host: url.host,
    owner: parts[0],
    repo: parts[parts.length - 1],
    namespace: parts.join('/'),
    canonical: `https://${url.host}/${parts.join('/')}`,
  }
}

/** 仓库在本机的 bare 镜像：地址 + 目录。 */
function mirrorOf(repoUrl) {
  const info = splitRepo(repoUrl)
  return { ...info, url: `${info.canonical}.git`, dir: join(cacheRoot, info.host, `${info.namespace}.git`) }
}

/** 确保 bare 镜像存在：只克隆一次，之后全靠增量 fetch。 */
function ensureMirror(repoUrl) {
  const mirror = mirrorOf(repoUrl)
  if (existsSync(join(mirror.dir, 'HEAD'))) return mirror
  rmSync(mirror.dir, { recursive: true, force: true })
  mkdirSync(dirname(mirror.dir), { recursive: true })
  console.error(`（首次镜像 ${mirror.canonical} → ${mirror.dir}，之后只拉增量）`)
  git(['clone', '--quiet', '--bare', mirror.url, mirror.dir])
  return mirror
}

/** 本地对象库里有没有这个提交。 */
function hasCommit(mirror, commit) {
  const key = `${mirror.dir}#${commit}`
  if (readyCommits.has(key)) return true
  const found = git(['--git-dir', mirror.dir, 'cat-file', '-e', `${commit}^{commit}`], { allowFailure: true }) !== undefined
  if (found) readyCommits.add(key)
  return found
}

/**
 * 把提交拉进镜像：先按已知 ref 拉（最省流量），再按提交号试，最后兜底全部分支与标签。
 *
 * 必须写明远端名 `origin`：只给一个 refspec 时 git 会把它当成「仓库地址」，
 * 报 `does not appear to be a git repository`，导致镜像永远停在首次 clone 的那份。
 */
function fetchCommit(mirror, commit, ref) {
  const fetch = (...refspecs) => git(['--git-dir', mirror.dir, 'fetch', '--quiet', '--no-tags', '--prune', 'origin', ...refspecs], { allowFailure: true })
  const known = ref ?? refsByCommit.get(`${mirror.url}#${commit}`)
  if (known !== undefined && known.startsWith('refs/')) fetch(`+${known}:${known}`)
  if (!hasCommit(mirror, commit)) fetch(commit)
  if (!hasCommit(mirror, commit)) fetch('+refs/heads/*:refs/heads/*', '+refs/tags/*:refs/tags/*')
  return hasCommit(mirror, commit)
}

/** 保证提交在本地可读（必要时增量拉取）；拿不到时返回 undefined。 */
export function ensureCommit(repoUrl, commit, ref) {
  const mirror = ensureMirror(repoUrl)
  if (hasCommit(mirror, commit)) return mirror
  return fetchCommit(mirror, commit, ref) ? mirror : undefined
}

/** 用 git ls-remote 把 ref 解析成 40 位提交（git 通道，不消耗 API 配额）。 */
export function resolveCommit(repoUrl, ref) {
  if (/^[0-9a-f]{40}$/u.test(ref)) return ref
  const mirror = mirrorOf(repoUrl)
  if (!remoteRefs.has(mirror.url)) {
    const refs = new Map()
    for (const line of git(['ls-remote', mirror.url]).split('\n')) {
      const [sha, name] = line.trim().split('\t')
      if (name !== undefined) refs.set(name, sha)
    }
    remoteRefs.set(mirror.url, refs)
  }
  const refs = remoteRefs.get(mirror.url)
  const candidates = ref.startsWith('refs/')
    ? [ref]
    : [`refs/heads/${ref}`, `refs/tags/${ref}^{}`, `refs/tags/${ref}`]
  for (const candidate of candidates) {
    const sha = refs.get(candidate)
    if (sha === undefined) continue
    // 注解标签要取 `^{}` 里指向的提交；顺手记下能拉到它的 ref，后续 fetch 更省。
    refsByCommit.set(`${mirror.url}#${sha}`, candidate.replace(/\^\{\}$/u, ''))
    return sha
  }
  const head = refs.get('HEAD')
  if (head !== undefined) {
    console.error(`⚠️  ${mirror.canonical} 上没有 ref「${ref}」，退回默认分支 HEAD（${head.slice(0, 8)}）`)
    refsByCommit.set(`${mirror.url}#${head}`, 'HEAD')
    return head
  }
  throw new Error(`在 ${mirror.canonical} 上找不到 ref：${ref}`)
}

/** 递归列出某个提交下的全部文件路径（读本地镜像）。 */
function listFrom(mirror, commit) {
  const output = git(['--git-dir', mirror.dir, 'ls-tree', '-r', '-z', '--name-only', `${commit}^{commit}`])
  return output.split('\0').filter((path) => path !== '')
}

/** 读某个提交下的单个文件（读本地镜像），不存在时抛错。 */
function readFrom(mirror, commit, path) {
  const text = git(['--git-dir', mirror.dir, 'cat-file', '-p', `${commit}:${path}`], { allowFailure: true })
  if (text === undefined) throw new Error(`提交 ${commit.slice(0, 8)} 里没有文件：${path}`)
  return text
}

/** 递归列出某个提交下的全部文件路径。 */
export function listFiles(repoUrl, commit) {
  const mirror = ensureCommit(repoUrl, commit)
  if (mirror === undefined) throw new Error(`提交 ${commit} 在 ${repoUrl} 的远端读不到（还没 push？或网络/仓库地址不对）`)
  return listFrom(mirror, commit)
}

/** 读取某个提交下单个文件的内容。 */
export function readFile(repoUrl, commit, path) {
  const mirror = ensureCommit(repoUrl, commit)
  if (mirror === undefined) throw new Error(`提交 ${commit} 在 ${repoUrl} 的远端读不到（还没 push？或网络/仓库地址不对）`)
  return readFrom(mirror, commit, path)
}

/** 读不到时返回 undefined，便于探测「仓库里有没有这个文件」。 */
export function tryReadFile(repoUrl, commit, path) {
  try {
    return readFile(repoUrl, commit, path)
  } catch {
    return undefined
  }
}

/**
 * 确认某个提交在远端真的存在（本地镜像里能读出对象即视为存在）。
 * @returns `{ exists, time }`；`time` 是提交时间（Unix 秒），取不到时 undefined。
 */
export function remoteCommit(repoUrl, commit) {
  const mirror = ensureCommit(repoUrl, commit)
  if (mirror === undefined) return { exists: false, time: undefined }
  const output = git(['--git-dir', mirror.dir, 'log', '-1', '--format=%ct', `${commit}^{commit}`], { allowFailure: true })
  const seconds = Number.parseInt(output?.trim() ?? '', 10)
  return { exists: true, time: Number.isFinite(seconds) ? seconds : undefined }
}

/** 提交时间（Unix 秒），取不到时返回 undefined。 */
export function commitTime(repoUrl, commit) {
  return remoteCommit(repoUrl, commit).time
}

/** 解析 SKILL.md 的 YAML frontmatter（只取技能需要的平坦字段）。 */
export function parseFrontmatter(text) {
  const normalized = text.replace(/^\uFEFF/u, '')
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/u.exec(normalized)
  if (match === null) return undefined
  const data = {}
  let key
  let block = []
  const flush = () => {
    if (key !== undefined) data[key] = block.length > 0 ? block.join('\n').trim() : undefined
    key = undefined
    block = []
  }
  for (const line of match[1].split(/\r?\n/u)) {
    const pair = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/u.exec(line)
    if (pair !== null) {
      flush()
      const value = pair[2].trim()
      if (value === '|' || value === '>' || value === '|-' || value === '>-') {
        key = pair[1]
      } else {
        data[pair[1]] = value.replace(/^(['"])([\s\S]*)\1$/u, '$2')
      }
      continue
    }
    if (key !== undefined && (line.trim() === '' || /^\s/u.test(line))) block.push(line.trim())
  }
  flush()
  return data
}

/**
 * 读仓库（或指定子目录）的打包元数据，判断它能不能被市场当 git 包安装。
 * `directory` 对应清单里的 `repository.directory`，缺省为仓库根。
 * 一次镜像到位后全部读本地，不再逐个文件发请求。
 * @returns `{ packageJson, bundlePatch, skills, warnings }`
 */
export function inspectBundle(repoUrl, commit, directory = '.') {
  const warnings = []
  const mirror = ensureCommit(repoUrl, commit)
  if (mirror === undefined) {
    warnings.push(`提交 ${commit} 在远端不存在（还没 push？本地镜像里也没有这个对象）`)
    return { packageJson: undefined, bundlePatch: undefined, skills: [], warnings, commitExists: false }
  }
  const segment = directory.replace(/^\.\/+/u, '').replace(/\/+$/u, '')
  const packageDir = segment === '' || segment === '.' ? '' : `${segment}/`
  const files = listFrom(mirror, commit)
  const read = (path) => {
    try {
      return readFrom(mirror, commit, path)
    } catch {
      return undefined
    }
  }

  // 先扫技能：即使仓库还没有打包骨架，也要能报出里面有哪些技能。
  // 包在子目录时只认该子目录下的 skills/，兄弟目录的技能不会进包。
  const skills = []
  const skillsRoot = `${packageDir}skills/`
  const escapedRoot = skillsRoot.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const skillPattern = new RegExp(`^${escapedRoot}([^/]+)/SKILL\\.md$`, 'u')
  for (const path of files.filter((file) => skillPattern.test(file))) {
    const text = read(path)
    const frontmatter = text === undefined ? undefined : parseFrontmatter(text)
    skills.push({
      name: frontmatter?.name ?? path.slice(skillsRoot.length).split('/')[0],
      description: frontmatter?.description ?? '',
      path,
      valid: (frontmatter?.name ?? '').trim() !== '' && (frontmatter?.description ?? '').trim() !== '',
    })
  }
  const invalidSkills = skills.filter((skill) => !skill.valid).map((skill) => skill.name)
  if (invalidSkills.length > 0) warnings.push(`这些技能缺少 name/description 会被 DSH 跳过：${invalidSkills.join('、')}`)

  const manifestPath = `${packageDir}package.json`
  const manifestText = files.includes(manifestPath) ? read(manifestPath) : undefined
  if (manifestText === undefined) {
    const where = packageDir === '' ? '仓库根' : `「${packageDir.replace(/\/$/u, '')}」目录`
    warnings.unshift(`${where}没有 package.json：市场只能「列出」它，装不了（先用 dsh-plugin-creator 或其它方式初始化组合包骨架）`)
    return { packageJson: undefined, bundlePatch: undefined, skills, warnings, commitExists: true }
  }
  let packageJson
  try {
    packageJson = JSON.parse(manifestText)
  } catch (error) {
    warnings.unshift(`${manifestPath} 不是合法 JSON：${error.message}`)
    return { packageJson: undefined, bundlePatch: undefined, skills, warnings, commitExists: true }
  }
  const bundlePatch = packageJson?.dsh?.bundle?.patch
  if (bundlePatch === undefined) warnings.unshift('package.json 没有 dsh.bundle.patch：DSH 会把它当普通依赖，而不是组合包')
  else {
    const patchFiles = Array.isArray(bundlePatch) ? bundlePatch : [bundlePatch]
    for (const patchFile of patchFiles) {
      if (!files.some((path) => path === `${packageDir}${patchFile.replace(/^\.\//u, '')}`)) warnings.push(`patch 文件不存在：${patchFile}`)
    }
  }
  if (skills.length > 0 && packageJson?.files !== undefined && !packageJson.files.includes('skills/') && !packageJson.files.includes('skills')) {
    warnings.push('package.json 的 files 没包含 skills/：打包时技能会被排除，装上也看不到')
  }
  return { packageJson, bundlePatch, skills, warnings, commitExists: true }
}
