<template>
  <div class="space-y-6">
    <div v-for="tk in toolkits" :key="tk.id" class="border border-base-300 rounded-lg p-4">
      <h4 class="font-semibold text-sm mb-3 flex items-center gap-2">
        <span class="badge badge-sm badge-primary">{{ tk.name }}</span>
        <span class="badge badge-xs" :class="tk.source === 'mcp' ? 'badge-accent' : 'badge-neutral'">{{ tk.source }}</span>
        <span v-if="showSource && tk.source === 'mcp'" class="text-xs text-base-content/40">
          {{ tk.transport }} {{ tk.version || tk.server_id }}
        </span>
        <span v-else-if="showSource" class="text-xs text-base-content/40">{{ tk.image_name }}:{{ tk.image_tag }} ({{ tk.agno_version }})</span>
        <span v-if="showExtraActions" class="ml-auto flex items-center gap-2">
          <button
            v-if="tk.extraAction"
            type="button"
            class="btn btn-ghost btn-xs gap-1"
            :class="{ loading: actionLoadingKey === actionKey(tk, tk.extraAction) }"
            :disabled="readonly || actionLoadingKey === actionKey(tk, tk.extraAction)"
            @click="$emit('extra-action', tk, tk.extraAction)"
          >
            {{ tk.extraAction.label }}
          </button>
        </span>
      </h4>

      <div class="grid grid-cols-1 gap-x-4 gap-y-3 lg:grid-cols-2">
        <div v-for="param in visibleParams(tk)" :key="param.name" class="flex items-center gap-2">
          <label
            class="shrink-0 text-xs font-medium w-36 text-right"
            :class="labelClass(tk, param.name)"
            :title="param.description || param.name"
          >
            <span v-if="param.required" class="text-error mr-0.5">*</span>{{ param.name }}
            <span v-if="param.description" class="text-base-content/40 whitespace-nowrap ml-1">?</span>
          </label>

          <div class="flex-1 min-w-0">
            <input
              v-if="param.type === 'boolean'"
              v-model="tk.values[param.name]"
              type="checkbox"
              class="checkbox checkbox-sm checkbox-primary"
              :disabled="readonly"
            />

            <select
              v-else-if="param.type === 'enum'"
              v-model="tk.values[param.name]"
              class="select select-bordered select-sm w-full"
              :disabled="readonly"
            >
              <option :value="undefined">{{ t('userForm.selectPlaceholder') }}</option>
              <option v-for="opt in param.options" :key="opt" :value="opt">{{ opt }}</option>
            </select>

            <input
              v-else-if="param.type === 'number'"
              v-model.number="tk.values[param.name]"
              type="number"
              class="input input-bordered input-sm w-full"
              autocomplete="off"
              :placeholder="String(param.default ?? '')"
              :disabled="readonly"
            />

            <input
              v-else-if="param.type === 'list'"
              v-model="tk.values[param.name]"
              type="text"
              class="input input-bordered input-sm w-full"
              autocomplete="off"
              :placeholder="t('toolkitParams.listPlaceholder')"
              :disabled="readonly"
              @blur="tk.values[param.name] = parseList(tk.values[param.name])"
            />

            <textarea
              v-else-if="param.type === 'object'"
              v-model="tk.values[param.name]"
              class="textarea textarea-bordered textarea-sm font-mono text-xs w-full"
              rows="2"
              autocomplete="off"
              :placeholder="t('toolkitParams.objectPlaceholder')"
              :disabled="readonly"
              @blur="tk.values[param.name] = parseJson(tk.values[param.name])"
            ></textarea>

            <input
              v-else
              v-model="tk.values[param.name]"
              :type="param.secret ? 'password' : 'text'"
              class="input input-bordered input-sm w-full"
              :autocomplete="param.secret ? 'new-password' : 'off'"
              :placeholder="String(param.default ?? '')"
              :disabled="readonly"
            />

          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { ToolkitConfigEntry } from '@/types'

type ExtraAction = NonNullable<ToolkitConfigEntry['extraAction']>

const props = defineProps<{
  toolkits: ToolkitConfigEntry[]
  readonly?: boolean
  showSource?: boolean
  showOrigin?: boolean
  showExtraActions?: boolean
  actionLoadingKey?: string | null
}>()

defineEmits<{
  (e: 'extra-action', toolkit: ToolkitConfigEntry, action: ExtraAction): void
}>()

const { t } = useI18n()

function parseList(v: unknown): string[] | undefined {
  if (v === undefined || v === null || v === '') return undefined
  if (Array.isArray(v)) return v.map(String).filter(Boolean)
  const str = String(v)
  if (!str.trim()) return undefined
  return str.split(',').map(s => s.trim()).filter(Boolean)
}

function parseJson(v: unknown): Record<string, any> | undefined {
  if (v === undefined || v === null || v === '') return undefined
  if (typeof v === 'object' && v !== null) return v as Record<string, any>
  const str = String(v).trim()
  if (!str) return undefined
  try { return JSON.parse(str) } catch { return undefined }
}

function isUserOverride(tk: ToolkitConfigEntry, paramName: string): boolean {
  return tk.user_values?.[paramName] !== undefined && tk.user_values?.[paramName] !== null && tk.user_values?.[paramName] !== ''
}

function isFromTemplate(tk: ToolkitConfigEntry, paramName: string): boolean {
  return tk.template_values?.[paramName] !== undefined && tk.template_values?.[paramName] !== null && tk.template_values?.[paramName] !== ''
}

function labelClass(tk: ToolkitConfigEntry, paramName: string): string {
  if (!props.showOrigin) return 'text-base-content/80'
  if (isUserOverride(tk, paramName)) return 'text-primary'
  if (isFromTemplate(tk, paramName)) return 'text-secondary'
  return 'text-base-content/80'
}

function actionKey(tk: ToolkitConfigEntry, action: ExtraAction): string {
  return `${tk.id}:${action.method}:${action.url}`
}

function visibleParams(tk: ToolkitConfigEntry) {
  return tk.constructor_params
}
</script>
