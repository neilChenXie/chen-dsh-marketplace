/**
 * 定宽紧凑序列化：短对象/短数组压成一行，超过宽度才换行。
 *
 * 只是排版，产出仍是标准 JSON，DSH 与任何解析器都不受影响。
 * 目的：生成的 index.json 保持清单式可读（`{ "en": …, "zh": … }` 一行），
 * 脚本每次整份重写也不会把这层排版抹掉。
 *
 * @module scripts/lib/compact-json
 */

const INDENT = '  '
const MAX_WIDTH = 100

/** 序列化成以换行结尾的紧凑 JSON 文本。 */
export function formatJson(value) {
  return `${render(value, 0, 0)}\n`
}

/** 可行时返回单行写法，不行（值里有 undefined）返回 undefined。 */
function inlineOf(value) {
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]'
    const items = value.map(inlineOf)
    if (items.some((item) => item === undefined)) return undefined
    return `[${items.join(', ')}]`
  }
  if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value)
    if (keys.length === 0) return '{}'
    const entries = []
    for (const key of keys) {
      const item = inlineOf(value[key])
      if (item === undefined) return undefined
      entries.push(`${JSON.stringify(key)}: ${item}`)
    }
    return entries.length === 0 ? '{}' : `{ ${entries.join(', ')} }`
  }
  return JSON.stringify(value) ?? 'null'
}

function render(value, depth, prefix) {
  const inline = inlineOf(value)
  if (inline !== undefined && depth * INDENT.length + prefix + inline.length <= MAX_WIDTH) return inline

  if (Array.isArray(value)) {
    const items = value.map((item) => `${INDENT.repeat(depth + 1)}${render(item, depth + 1, 0)}`)
    return `[\n${items.join(',\n')}\n${INDENT.repeat(depth)}]`
  }

  if (value !== null && typeof value === 'object') {
    const entries = Object.keys(value).map((key) => {
      const name = JSON.stringify(key)
      return `${INDENT.repeat(depth + 1)}${name}: ${render(value[key], depth + 1, name.length + 2)}`
    })
    return `{\n${entries.join(',\n')}\n${INDENT.repeat(depth)}}`
  }

  return inline ?? 'null'
}
