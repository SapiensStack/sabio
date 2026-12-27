<template>
  <div ref="vditorWrap" class="vditor-wrap"></div>
</template>

<script setup lang="ts">
import { ref, watch, computed, onMounted, onBeforeUnmount } from 'vue'
import Vditor from 'vditor'
import 'vditor/dist/index.css'
import { useClientSettings } from '@/composables/useClientSettings'

const props = defineProps<{
  modelValue: string
  height?: number
  placeholder?: string
  readonly?: boolean
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', val: string): void
}>()

const vditorWrap = ref<HTMLElement>()
let vditor: Vditor | null = null
let suppressWatch = false

const { settings } = useClientSettings()
const isDark = computed(() => settings.value.theme === 'dracula')

function applyThemeAttr(dark: boolean) {
  if (!vditorWrap.value) return
  if (dark) {
    vditorWrap.value.setAttribute('data-theme', 'dark')
  } else {
    vditorWrap.value.removeAttribute('data-theme')
  }
}

function applyReadonly(readonly: boolean | undefined) {
  if (!vditor) return
  if (readonly) vditor.disabled()
  else vditor.enable()
}

function createEditor(initVal: string) {
  if (vditor) {
    vditor.destroy()
    vditor = null
  }

  applyThemeAttr(isDark.value)

  vditor = new Vditor(vditorWrap.value!, {
    mode: 'ir',
    theme: isDark.value ? 'dark' : 'classic',
    height: props.height ?? 480,
    placeholder: props.placeholder ?? '',
    value: initVal,
    cache: { enable: false },
    toolbar: [],
    input(val) {
      if (suppressWatch) return
      emit('update:modelValue', val)
    },
    after() {
      // 初始化完成后确保值已设置
      if (initVal && vditor) {
        suppressWatch = true
        vditor.setValue(initVal)
        suppressWatch = false
      }
      applyReadonly(props.readonly)
    },
  })
}

/** 强制重建编辑器并设置新值（用于恢复默认等场景） */
function forceSet(val: string) {
  createEditor(val)
  suppressWatch = true
  emit('update:modelValue', val)
  suppressWatch = false
}

/** 获取编辑器当前内容（save 时使用） */
function getValue(): string {
  if (!vditor) return props.modelValue
  return vditor.getValue()
}

/** 弹层动画结束后由父组件主动调用，强制刷新布局（tab 切换场景） */
function refresh() {
  // Vditor 没有 refresh API，重新设置一次值触发内部重排
  if (!vditor) return
  const val = vditor.getValue()
  suppressWatch = true
  vditor.setValue(val)
  suppressWatch = false
}

onMounted(() => {
  createEditor(props.modelValue)
})

// 外部 value 变化时同步进编辑器
watch(() => props.modelValue, (val) => {
  if (!vditor) return
  const current = vditor.getValue()
  if (current === val) return
  suppressWatch = true
  vditor.setValue(val)
  suppressWatch = false
})

watch(() => props.readonly, (readonly) => {
  applyReadonly(readonly)
})

// 主题变化时重建编辑器（Vditor theme 只能在构造时传入，需要重建）
watch(isDark, () => {
  if (!vditor) return
  const val = vditor.getValue()
  vditor.destroy()
  vditor = null
  createEditor(val)
})

onBeforeUnmount(() => {
  vditor?.destroy()
  vditor = null
})

defineExpose({ forceSet, getValue, refresh })
</script>

<style scoped>
.vditor-wrap {
  border-radius: 0.5rem;
  overflow: hidden;
}

/* 无工具栏时编辑区四角均圆 */
.vditor-wrap :deep(.vditor-content) {
  border-radius: 0.5rem;
}

/* 编辑区字体 */
.vditor-wrap :deep(.vditor-ir) {
  font-family: 'JetBrains Mono', 'Fira Code', monospace, sans-serif;
  font-size: 14px;
  line-height: 1.6;
}

/* ── 亮色主题预览区 / ir 渲染区补丁（Tailwind preflight 抹平了原生标签样式） ── */
.vditor-wrap :deep(.vditor-reset) h1 { font-size: calc(1.375rem + 1.5vw); font-weight: 700; line-height: 1.3; margin-bottom: .5rem; }
.vditor-wrap :deep(.vditor-reset) h2 { font-size: calc(1.325rem + .9vw);  font-weight: 700; line-height: 1.3; margin-bottom: .5rem; }
.vditor-wrap :deep(.vditor-reset) h3 { font-size: calc(1.3rem + .6vw);    font-weight: 700; line-height: 1.3; margin-bottom: .5rem; }
.vditor-wrap :deep(.vditor-reset) h4 { font-size: calc(1.275rem + .3vw);  font-weight: 700; line-height: 1.3; margin-bottom: .5rem; }
.vditor-wrap :deep(.vditor-reset) h5 { font-size: 1.25rem;                font-weight: 700; line-height: 1.3; margin-bottom: .5rem; }
.vditor-wrap :deep(.vditor-reset) h6 { font-size: 1rem;                   font-weight: 700; line-height: 1.3; margin-bottom: .5rem; }

.vditor-wrap :deep(.vditor-reset) p          { margin-bottom: 0.75em; line-height: 1.7; }
.vditor-wrap :deep(.vditor-reset) ul         { list-style: disc;    padding-left: 1.5em; }
.vditor-wrap :deep(.vditor-reset) ol         { list-style: decimal; padding-left: 1.5em; }
.vditor-wrap :deep(.vditor-reset) strong     { font-weight: 700; }
.vditor-wrap :deep(.vditor-reset) a          { color: #2563eb; text-decoration: underline; }
.vditor-wrap :deep(.vditor-reset) a:hover    { color: #1d4ed8; }
.vditor-wrap :deep(.vditor-reset) blockquote {
  border-left: 4px solid #d1d5db;
  margin: .75rem 0;
  padding: .25rem 0 .25rem 1rem;
  color: #6b7280;
}

/* ── 暗色主题覆盖 ── */
/* Vditor dark 主题内置了大部分暗色样式，这里只补 DaisyUI dracula 色值对齐 */
.vditor-wrap[data-theme='dark'] :deep(.vditor-content) {
  background: #1d232a;
  border-color: #3d4451;
}

/* 编辑区文字色明确覆盖，防止 Vditor dark 内置色和 DaisyUI dracula 背景冲突 */
.vditor-wrap[data-theme='dark'] :deep(.vditor-ir),
.vditor-wrap[data-theme='dark'] :deep(.vditor-ir pre.vditor-reset) {
  color: #cdd6f4 !important;
  background: #1d232a !important;
  caret-color: #cdd6f4;
}

/* ir 模式下 markdown 符号（* # ` 等）颜色 */
.vditor-wrap[data-theme='dark'] :deep(.vditor-ir span.vditor-ir__marker) {
  color: #6c7086 !important;
}

/* 选中区背景 */
.vditor-wrap[data-theme='dark'] :deep(.vditor-ir .vditor-ir__node--expand) {
  background: #2a303c;
}

.vditor-wrap[data-theme='dark'] :deep(.vditor-reset) h1,
.vditor-wrap[data-theme='dark'] :deep(.vditor-reset) h2,
.vditor-wrap[data-theme='dark'] :deep(.vditor-reset) h3,
.vditor-wrap[data-theme='dark'] :deep(.vditor-reset) h4,
.vditor-wrap[data-theme='dark'] :deep(.vditor-reset) h5,
.vditor-wrap[data-theme='dark'] :deep(.vditor-reset) h6 {
  color: #cdd6f4;
}

.vditor-wrap[data-theme='dark'] :deep(.vditor-reset) a          { color: #89b4fa; }
.vditor-wrap[data-theme='dark'] :deep(.vditor-reset) code,
.vditor-wrap[data-theme='dark'] :deep(.vditor-reset) pre        { background: #2a303c; color: #cba6f7; }
.vditor-wrap[data-theme='dark'] :deep(.vditor-reset) blockquote { color: #7c8898; border-left-color: #3d4451; }
.vditor-wrap[data-theme='dark'] :deep(.vditor-reset) table th,
.vditor-wrap[data-theme='dark'] :deep(.vditor-reset) table td   { border-color: #3d4451; }
.vditor-wrap[data-theme='dark'] :deep(.vditor-reset) table tr:nth-child(even) { background: #2a303c; }
</style>
