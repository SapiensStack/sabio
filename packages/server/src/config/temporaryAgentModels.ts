import type { EnvVarItem } from '../services/presetEnvVars.js'

type CreatorModel = {
  modelId: string
  provider: string
  overrides: Record<string, string>
}

export function resolveTemporaryAgentModel(
  runtime: 'agno' | 'paseo',
  overrides: Record<string, string>,
  defaults: EnvVarItem[],
): CreatorModel | { error: string } {
  const env = new Map(defaults
    .filter(item => !item.dynamic && item.value)
    .map(item => [item.key.trim(), item.value]))
  const read = (key: string) => (overrides[key] ?? env.get(key) ?? '').trim()

  if (runtime === 'agno') {
    const model = read('AGNO_MODEL')
    const separator = model.indexOf(':')
    if (separator <= 0 || !model.slice(separator + 1).trim()) {
      return { error: 'Creator must configure AGNO_MODEL as provider:model_id' }
    }
    const provider = model.slice(0, separator)
    if (provider === 'custom' && !read('AGNO_LLM_BASE_URL')) {
      return { error: 'Creator must configure AGNO_LLM_BASE_URL for custom models' }
    }
    return { modelId: model.slice(separator + 1), provider, overrides: { ...overrides, AGNO_MODEL: model } }
  }

  const modelId = read('PASEO_MODEL')
  const provider = read('PASEO_PROVIDER')
  if (!modelId || !provider) {
    return { error: 'Configure PASEO_PROVIDER and PASEO_MODEL explicitly; daemon defaults are not visible to Sabio' }
  }
  if (provider !== 'claude' && provider !== 'codex') {
    return { error: 'PASEO_PROVIDER cannot be mapped to an Agno provider' }
  }
  const claude = provider === 'claude'
  const key = claude ? 'ANTHROPIC_API_KEY' : 'OPENAI_API_KEY'
  const apiKey = overrides[key]?.trim()
  if (!apiKey) return { error: 'Creator must configure member-level ' + key }
  const baseUrl = read(claude ? 'ANTHROPIC_BASE_URL' : 'OPENAI_BASE_URL')
  const agnoProvider = claude ? 'anthropic' : baseUrl ? 'custom' : 'openai'
  const target: Record<string, string> = {
    AGNO_MODEL: agnoProvider + ':' + modelId,
    AGNO_API_KEY: apiKey,
  }
  if (baseUrl) target[claude ? 'ANTHROPIC_BASE_URL' : 'AGNO_LLM_BASE_URL'] = baseUrl
  return { modelId, provider: agnoProvider, overrides: target }
}
