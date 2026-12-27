export type ToolkitConfigs = Record<string, Record<string, any>>

/**
 * 合并模板级默认值和成员级覆盖值。
 *
 * 优先级：成员级覆盖值 > 模板级默认值。运行时上报默认值不在这里合并，
 * 由调用方在展示或下发具体参数定义时按 constructor_params[].default 兜底。
 */
export function mergeToolkitConfigs(
  templateConfigs: ToolkitConfigs | null | undefined,
  userConfigsValue: ToolkitConfigs | null | undefined,
): ToolkitConfigs {
  const merged: ToolkitConfigs = {}
  for (const [tkId, values] of Object.entries(templateConfigs ?? {})) {
    if (values && typeof values === 'object' && !Array.isArray(values)) merged[tkId] = { ...values }
  }
  for (const [tkId, values] of Object.entries(userConfigsValue ?? {})) {
    if (!values || typeof values !== 'object' || Array.isArray(values)) continue
    merged[tkId] = { ...(merged[tkId] ?? {}), ...values }
  }
  return merged
}

export function pickToolkitConfigValues(
  values: Record<string, any> | null | undefined,
  allowedParamNames: Iterable<string>,
): Record<string, any> {
  const allowed = new Set(allowedParamNames)
  const picked: Record<string, any> = {}
  for (const [key, value] of Object.entries(values ?? {})) {
    if (!allowed.has(key)) continue
    if (value === undefined || value === null || value === '') continue
    picked[key] = value
  }
  return picked
}
