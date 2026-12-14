/**
 * 索引格式 1 的内置降级检查。
 *
 * 只在找不到 DSH 自带的 `@deepseek-ai/dsh-plugin-market-index` 时使用：
 * 规则与运行时校验器等价（遇到第一条违规就抛错，并带上 JSON 路径），
 * 但不做完整 URL 规范化和 icon data: 负载的字节上限等细节。
 */

const LANGUAGE_ID = /^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/u
const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/u
const SEMVER =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?$/u
const COMMIT = /^[0-9a-f]{40}$/u
const PATH_SEGMENT = /^[A-Za-z0-9._@+-]+$/u
const MAX_PUBLISH_TIMESTAMP = 1e11

export class MarketIndexError extends Error {
  constructor(path, reason) {
    super(`${path} ${reason}`)
    this.name = 'MarketIndexError'
    this.path = path
    this.reason = reason
  }
}

/** 校验索引并返回规范化的结果。 */
export function parseMarketIndex(value, indexUrl) {
  if (!URL.canParse(indexUrl)) fail('$', `index URL ${JSON.stringify(indexUrl)} must be an absolute URL`)
  const base = new URL(indexUrl)
  const object = objectAt(value, '$')
  if (object.format !== 1) fail('$.format', 'must be 1')
  const metadata = metadataAt(object.metadata, '$.metadata')
  if (!Array.isArray(object.plugins)) fail('$.plugins', 'must be an array')
  const names = new Set()
  const plugins = object.plugins.map((entry, position) => {
    const plugin = pluginAt(entry, `$.plugins[${position}]`, metadata, base)
    if (names.has(plugin.name)) fail(`$.plugins[${position}].name`, `duplicates ${plugin.name}`)
    names.add(plugin.name)
    return plugin
  })
  const title = localizedText(object.title, '$.title')
  const description = object.description === undefined ? undefined : localizedText(object.description, '$.description')
  return { format: 1, title, ...(description === undefined ? {} : { description }), metadata, plugins }
}

/** 构造安装参数：npm 为 name@version，git 为 git+https 固定提交。 */
export function marketInstallTarget(name, version) {
  const source = version.source
  if (source.type === 'npm') {
    return { spec: `${name}@${version.version}`, ...(source.registry === undefined ? {} : { registry: source.registry }) }
  }
  const url = source.url.endsWith('.git') ? source.url : `${source.url}.git`
  return { spec: `git+${url}#${source.commit}${source.path === undefined ? '' : `&path:/${source.path}`}` }
}

function pluginAt(value, path, index, indexUrl) {
  const object = objectAt(value, path)
  const name = stringAt(object.name, `${path}.name`)
  if (!PACKAGE_NAME.test(name)) fail(`${path}.name`, 'must be a valid npm package name')
  const plugin = { name }
  for (const field of ['title', 'description']) {
    if (object[field] !== undefined) plugin[field] = localizedText(object[field], `${path}.${field}`)
  }
  if (object.icon !== undefined) plugin.icon = iconAt(object.icon, `${path}.icon`, indexUrl)
  if (object.author !== undefined) plugin.author = stringAt(object.author, `${path}.author`)
  if (object.homepage !== undefined) plugin.homepage = httpUrl(object.homepage, `${path}.homepage`, ['https:', 'http:'], true)
  if (object.repository !== undefined) {
    const repository = objectAt(object.repository, `${path}.repository`)
    plugin.repository = {
      url: httpUrl(repository.url, `${path}.repository.url`, ['https:', 'http:'], false),
      ...(repository.directory === undefined ? {} : { directory: packagePath(repository.directory, `${path}.repository.directory`) }),
    }
  }
  plugin.metadata = pluginMetadata(object.metadata, `${path}.metadata`, index)
  if (!Array.isArray(object.versions) || object.versions.length === 0) fail(`${path}.versions`, 'must be a non-empty array')
  const seen = new Set()
  plugin.versions = object.versions.map((entry, position) => {
    const at = `${path}.versions[${position}]`
    const version = versionAt(entry, at)
    if (seen.has(version.version)) fail(`${at}.version`, `duplicates ${version.version}`)
    seen.add(version.version)
    return version
  })
  return plugin
}

function versionAt(value, path) {
  const object = objectAt(value, path)
  const version = stringAt(object.version, `${path}.version`)
  if (!SEMVER.test(version)) fail(`${path}.version`, 'must be an exact SemVer version')
  const publishTimestamp = object.publishTimestamp
  if (!Number.isInteger(publishTimestamp) || publishTimestamp < 0 || publishTimestamp >= MAX_PUBLISH_TIMESTAMP) {
    fail(`${path}.publishTimestamp`, 'must be an integer number of Unix seconds in [0, 10^11)')
  }
  const source = objectAt(object.source, `${path}.source`)
  let parsedSource
  if (source.type === 'npm') {
    parsedSource = {
      type: 'npm',
      ...(source.registry === undefined ? {} : { registry: httpUrl(source.registry, `${path}.source.registry`, ['https:', 'http:'], false) }),
    }
  } else if (source.type === 'git') {
    const commit = stringAt(source.commit, `${path}.source.commit`)
    if (!COMMIT.test(commit)) fail(`${path}.source.commit`, 'must be a lowercase 40-hex-digit commit SHA')
    parsedSource = {
      type: 'git',
      url: gitUrl(source.url, `${path}.source.url`),
      commit,
      ...(source.path === undefined ? {} : { path: packagePath(source.path, `${path}.source.path`) }),
    }
  } else {
    fail(`${path}.source.type`, 'must be "npm" or "git"')
  }
  const engines = object.engines === undefined ? {} : enginesAt(object.engines, `${path}.engines`)
  return { version, publishTimestamp, source: parsedSource, engines }
}

function enginesAt(value, path) {
  const object = objectAt(value, path)
  if (object.dsh === undefined) return {}
  const range = stringAt(object.dsh, `${path}.dsh`)
  if (range.startsWith('workspace:')) fail(`${path}.dsh`, 'must not be a workspace: range')
  if (!isSemverRange(range)) fail(`${path}.dsh`, 'must be a SemVer range')
  return { dsh: range }
}

function metadataAt(value, path) {
  const object = value === undefined ? {} : objectAt(value, path)
  const group = (key, read) => {
    const members = object[key] === undefined ? {} : objectAt(object[key], `${path}.${key}`)
    const result = {}
    for (const [id, member] of Object.entries(members)) {
      if (id === '') fail(path, 'must not declare an empty id')
      result[id] = read(objectAt(member, `${path}.${key}.${id}`), `${path}.${key}.${id}`)
    }
    return result
  }
  return {
    categories: group('categories', (member, at) => ({ title: localizedText(member.title, `${at}.title`) })),
    labels: group('labels', (member, at) => ({ title: localizedText(member.title, `${at}.title`) })),
    sortKeys: group('sortKeys', (member, at) => {
      if (member.order !== 'asc' && member.order !== 'desc') fail(`${at}.order`, 'must be "asc" or "desc"')
      return { title: localizedText(member.title, `${at}.title`), order: member.order }
    }),
  }
}

function pluginMetadata(value, path, index) {
  const object = value === undefined ? {} : objectAt(value, path)
  const declared = (id, at, pool) => {
    const text = stringAt(id, at)
    if (!Object.hasOwn(pool, text)) fail(at, `references undeclared id ${JSON.stringify(text)}`)
    return text
  }
  return {
    ...(object.category === undefined ? {} : { category: declared(object.category, `${path}.category`, index.categories) }),
    keywords: object.keywords === undefined ? [] : object.keywords.map((keyword, position) => stringAt(keyword, `${path}.keywords[${position}]`)),
    labels: object.labels === undefined ? [] : object.labels.map((label, position) => declared(label, `${path}.labels[${position}]`, index.labels)),
    sortKeys: Object.fromEntries(
      Object.entries(object.sortKeys === undefined ? {} : objectAt(object.sortKeys, `${path}.sortKeys`)).map(([id, value]) => {
        declared(id, `${path}.sortKeys.${id}`, index.sortKeys)
        if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${path}.sortKeys.${id}`, 'must be a finite number')
        return [id, value]
      }),
    ),
  }
}

function localizedText(value, path) {
  if (typeof value === 'string') return stringAt(value, path)
  const object = objectAt(value, path)
  const text = {}
  for (const [language, member] of Object.entries(object)) {
    if (!LANGUAGE_ID.test(language)) fail(`${path}.${language}`, 'must be keyed by a lowercase language id')
    text[language] = stringAt(member, `${path}.${language}`)
  }
  if (!Object.hasOwn(text, 'en')) fail(path, 'must contain en')
  return text
}

function iconAt(value, path, indexUrl) {
  const text = stringAt(value, path)
  if (text.startsWith('data:')) return text
  let resolved
  try {
    resolved = new URL(text, indexUrl)
  } catch {
    fail(path, 'must be a URL reference')
  }
  if (resolved.protocol !== 'https:' && resolved.origin !== new URL(indexUrl).origin) {
    fail(path, 'must resolve to https or the index origin')
  }
  return resolved.href
}

function gitUrl(value, path) {
  const url = httpUrl(value, path, ['https:'], false)
  if (!/^(?:\/[^/]+){2,}$/u.test(new URL(url).pathname)) fail(path, 'must name a repository with at least two path segments')
  if (/\.(?:tgz|tar\.gz)$/iu.test(new URL(url).pathname)) fail(path, 'must name a repository, not a tarball')
  return url
}

function packagePath(value, path) {
  const text = stringAt(value, path)
  if (text.split('/').some((segment) => segment === '.' || segment === '..' || !PATH_SEGMENT.test(segment))) {
    fail(path, 'must be a relative directory without . or .. segments')
  }
  return text
}

function httpUrl(value, path, protocols, allowQueryOrFragment) {
  const text = stringAt(value, path)
  let url
  try {
    url = new URL(text)
  } catch {
    fail(path, 'must be an absolute URL')
  }
  if (!protocols.includes(url.protocol)) fail(path, `must use ${protocols.join(' or ')}`)
  if (url.username !== '' || url.password !== '') fail(path, 'must not contain credentials')
  if (!allowQueryOrFragment && (url.href.includes('?') || url.href.includes('#'))) fail(path, 'must not contain a query or fragment')
  return url.href
}

function objectAt(value, path) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail(path, 'must be an object')
  return value
}

function stringAt(value, path) {
  if (typeof value !== 'string' || value.trim() === '') fail(path, 'must be a string with a non-whitespace character')
  return value
}

/** 极简 SemVer 范围检查：接受 `*`、比较式组合与 `||`。 */
function isSemverRange(range) {
  if (range.trim() === '*' || range.trim() === '') return range.trim() === '*'
  return /^(\s*(?:>=|<=|>|<|=|\^|~)?v?\d+(?:\.\d+){0,2}(?:-[0-9A-Za-z.-]+)?\s*)(\s*(?:\|\|\s*)?(?:>=|<=|>|<|=|\^|~)?v?\d*(?:\.\d+){0,2}(?:-[0-9A-Za-z.-]+)?\s*)*$/u.test(range)
}

function fail(path, reason) {
  throw new MarketIndexError(path, reason)
}