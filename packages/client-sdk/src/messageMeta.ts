export type SabioMetaFieldValue = string | number | boolean | null | undefined

export interface BuildSabioMetaOptions {
  /** sabio://<namespace>/v<version> 里的命名空间。 */
  namespace: string
  /** 路径里的协议版本，默认 1。 */
  version?: number
  /** query string 里的元数据字段，空值会被跳过。 */
  fields?: Record<string, SabioMetaFieldValue>
}

export interface SabioMessageMeta {
  /** 从 URL host 里解析出来的命名空间。 */
  namespace: string
  /** 从 URL path 里解析出来的协议版本，例如 /v1 -> 1。 */
  version: number
  /** 解码后的 query string 字段。 */
  fields: Record<string, string>
  /** 完整的 Markdown 图片 token，例如 ![](sabio://wfe/v1?instanceId=...)。 */
  raw: string
  /** 从 Markdown 图片 token 里提取出的 sabio:// 原始 URL。 */
  url: string
  /** 原 token 在原始正文中的起始位置。 */
  start: number
  /** 原 token 在原始正文中的结束位置。 */
  end: number
}

// 同时兼容 ![](sabio://wfe/v1?...) 和 ![](<sabio://wfe/v1?...>)。
const META_IMAGE_RE = /!\[[^\]\n]*\]\(\s*<?(sabio:\/\/[^)\s>]+)>?\s*\)/g
const NAMESPACE_RE = /^[A-Za-z][A-Za-z0-9_-]*$/
const FIELD_KEY_RE = /^[A-Za-z][A-Za-z0-9_-]*$/
const VERSION_RE = /^\/v([1-9][0-9]*)$/

interface MessageLine {
  start: number
  text: string
}

/** 从指定位置向前读取一行，不扫描更早的正文。 */
function readPreviousLine(content: string, before: number): MessageLine | null {
  if (before <= 0) return null
  const end = content[before - 1] === '\n' ? before - 1 : before
  const start = content.lastIndexOf('\n', end - 1) + 1
  return { start, text: content.slice(start, end) }
}

/** 判断整行是否只包含一个合法 Sabio meta token。 */
function isSabioMetaLine(line: string): boolean {
  const metas = parseSabioMeta(line)
  return metas.length === 1 && metas[0].start === 0 && metas[0].end === line.length
}

/** 从消息末尾倒序定位尾部 meta 块，不解析更早的正文。 */
function findTrailingMetaBlockStart(content: string): number | null {
  let line = readPreviousLine(content, content.length)
  if (!line || !isSabioMetaLine(line.text)) return null

  let blockStart = line.start
  let cursor = line.start
  while ((line = readPreviousLine(content, cursor)) !== null) {
    if (line.text === '') {
      cursor = line.start
      continue
    }
    if (!isSabioMetaLine(line.text)) break
    blockStart = line.start
    cursor = line.start
  }

  return blockStart === 0 || content.slice(blockStart - 2, blockStart) === '\n\n'
    ? blockStart
    : null
}

/** 仅检查最后一行是否为合法 meta token，避免 append 时扫描整段消息。 */
function endsWithSabioMeta(content: string): boolean {
  const lastLineStart = content.lastIndexOf('\n') + 1
  return isSabioMetaLine(content.slice(lastLineStart))
}

/** 在写入 URL host 之前校验命名空间。 */
function assertNamespace(namespace: string): void {
  if (!NAMESPACE_RE.test(namespace)) {
    throw new Error(`invalid Sabio meta namespace: ${namespace}`)
  }
}

/** 保持 query key 是稳定合法的标识符，方便下游按字段名路由。 */
function assertFieldKey(key: string): void {
  if (!FIELD_KEY_RE.test(key)) {
    throw new Error(`invalid Sabio meta field key: ${key}`)
  }
}

/** 默认使用协议 v1，并拒绝 0 / 负数 / 非整数版本。 */
function normalizeVersion(version: number | undefined): number {
  const v = version ?? 1
  if (!Number.isInteger(v) || v <= 0) {
    throw new Error(`invalid Sabio meta version: ${version}`)
  }
  return v
}

/**
 * 生成一个 Sabio meta Markdown 图片 token。
 *
 * 示例：
 *   buildSabioMeta({ namespace: 'wfe', fields: { instanceId: 'abc' } })
 *   -> ![](sabio://wfe/v1?instanceId=abc)
 */
export function buildSabioMeta(opts: BuildSabioMetaOptions): string {
  const namespace = opts.namespace.trim()
  assertNamespace(namespace)
  const version = normalizeVersion(opts.version)

  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(opts.fields ?? {})) {
    // 空值表示“字段不存在”；空字符串会按真实值保留。
    if (value === null || value === undefined) continue
    assertFieldKey(key)
    params.set(key, String(value))
  }

  const query = params.toString()
  const url = `sabio://${namespace}/v${version}${query ? `?${query}` : ''}`
  return `![](${url})`
}

/**
 * 按统一格式把一个或多个 meta token 拼到正文后面：
 * 正文 + 空行 + 每行一个 meta token。
 */
export function appendSabioMeta(content: string, meta: string | string[] | BuildSabioMetaOptions | BuildSabioMetaOptions[]): string {
  const metaLines = (Array.isArray(meta) ? meta : [meta]).map(item => (
    // 已经组装好的 token 也直接接受，方便协议特定调用方复用。
    typeof item === 'string' ? item : buildSabioMeta(item)
  ))
  if (metaLines.length === 0) return content

  const suffix = metaLines.join('\n')
  if (!content) return suffix

  const separator = endsWithSabioMeta(content) ? '\n' : '\n\n'
  return `${content}${separator}${suffix}`
}

/**
 * 从原始消息正文里解析出所有 Sabio meta token。
 *
 * 遇到非法或不像协议的 Markdown 图片时直接跳过，不抛异常，
 * 避免普通消息展示和投递被脏内容影响。
 */
export function parseSabioMeta(content: string): SabioMessageMeta[] {
  const result: SabioMessageMeta[] = []

  for (const match of content.matchAll(META_IMAGE_RE)) {
    const raw = match[0]
    const url = match[1]
    const start = match.index ?? -1
    const end = start >= 0 ? start + raw.length : -1

    try {
      const parsed = new URL(url)
      // 这里理论上已被正则拦住，但保留一层容错，避免后续调整正则时解析器变脆。
      if (parsed.protocol !== 'sabio:') continue

      // 只有 /vN 才算合法协议路径，其它 sabio:// 地址一律忽略。
      const versionMatch = VERSION_RE.exec(parsed.pathname)
      if (!versionMatch) continue

      const fields: Record<string, string> = {}
      for (const [key, value] of parsed.searchParams.entries()) {
        fields[key] = value
      }

      result.push({
        namespace: parsed.hostname,
        version: Number(versionMatch[1]),
        fields,
        raw,
        url,
        start,
        end,
      })
    } catch {
      // Markdown 图片里如果 URL 乱了，也不要影响正常消息处理。
      continue
    }
  }

  return result
}

/** 返回某个 namespace/version 对应的第一条 meta。 */
export function findSabioMeta(content: string, namespace: string, version = 1): SabioMessageMeta | null {
  return parseSabioMeta(content).find(meta => meta.namespace === namespace && meta.version === version) ?? null
}

/**
 * 从正文里移除 Sabio meta token，供展示或喂给 LLM 使用。
 *
 * 对 appendSabioMeta 追加在正文末尾的 meta 块，会同时删除 SDK 自己添加的两个换行；
 * 正文原有的空格和换行保持不变。协议约定 meta 只存在于消息末尾。
 */
export function stripSabioMeta(content: string): string {
  const blockStart = findTrailingMetaBlockStart(content)
  return blockStart === null
    ? content
    : blockStart === 0
      ? ''
      : content.slice(0, blockStart - 2)
}
