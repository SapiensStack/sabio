<template>
  <div ref="containerEl" class="log-editor h-full min-h-0 w-full overflow-hidden rounded border border-base-300"></div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker'
import { useTheme } from '@/composables/useTheme'
import type * as Monaco from 'monaco-editor/esm/vs/editor/editor.api'

/** 只读日志编辑器参数。 */
const props = withDefaults(defineProps<{
  lines: string[]
  wordWrap?: boolean
}>(), {
  wordWrap: false,
})
const emit = defineEmits<{
  reachTop: []
}>()

const { theme } = useTheme()

const containerEl = ref<HTMLDivElement | null>(null)
let monaco: typeof Monaco | null = null
let editor: Monaco.editor.IStandaloneCodeEditor | null = null
let model: Monaco.editor.ITextModel | null = null
let scrollDisposable: Monaco.IDisposable | null = null
let openFindAfterCreate = false
let scrollToBottomAfterCreate = false
let pendingScrollTop: number | null = null
let stickToBottom = true

const value = computed(() => props.lines.join('\n'))

function editorTheme(): string {
  return theme.value === 'dracula' ? 'vs-dark' : 'vs'
}

async function createEditor(): Promise<void> {
  if (!containerEl.value || editor) return
  self.MonacoEnvironment = {
    getWorker() {
      return new EditorWorker()
    },
  }
  monaco = await import('monaco-editor/esm/vs/editor/editor.api')
  await import('monaco-editor/esm/vs/base/browser/ui/codicons/codiconStyles')
  await import('monaco-editor/esm/vs/editor/contrib/find/browser/findController')
  if (!containerEl.value || editor) return

  model = monaco.editor.createModel(value.value, 'log')
  editor = monaco.editor.create(containerEl.value, {
    model,
    readOnly: true,
    domReadOnly: true,
    automaticLayout: true,
    theme: editorTheme(),
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
    fontSize: 12,
    lineHeight: 20,
    lineNumbers: 'on',
    minimap: { enabled: true },
    renderLineHighlight: 'line',
    scrollBeyondLastLine: false,
    wordWrap: props.wordWrap ? 'on' : 'off',
    wrappingStrategy: 'advanced',
    tabSize: 2,
    overviewRulerBorder: false,
    contextmenu: true,
  })
  scrollDisposable = editor.onDidScrollChange((event) => {
    stickToBottom = isAtBottom()
    if (event.scrollTop <= 40) emit('reachTop')
  })
  if (openFindAfterCreate) {
    openFindAfterCreate = false
    openFind()
  }
  if (pendingScrollTop !== null) {
    const nextScrollTop = pendingScrollTop
    pendingScrollTop = null
    setScrollTop(nextScrollTop)
  } else if (scrollToBottomAfterCreate) {
    scrollToBottomAfterCreate = false
    scrollToBottom()
  }
}

function openFind(): void {
  if (!editor) {
    openFindAfterCreate = true
    return
  }
  editor.focus()
  editor.getAction('actions.find')?.run()
}

function getScrollTop(): number {
  return editor?.getScrollTop() ?? 0
}

function setScrollTop(scrollTop: number): void {
  if (!editor) {
    pendingScrollTop = scrollTop
    return
  }
  editor.setScrollTop(scrollTop)
}

function getLineHeight(): number {
  if (!editor || !monaco) return 20
  return editor.getOption(monaco.editor.EditorOption.lineHeight)
}

function isNearBottom(): boolean {
  if (!editor) return true
  const layout = editor.getLayoutInfo()
  return editor.getScrollHeight() - editor.getScrollTop() - layout.height < 80
}

function isAtBottom(): boolean {
  if (!editor) return true
  const layout = editor.getLayoutInfo()
  return editor.getScrollHeight() - editor.getScrollTop() - layout.height <= 2
}

function hasVerticalScroll(): boolean {
  if (!editor) return true
  return editor.getScrollHeight() > editor.getLayoutInfo().height + 1
}

function scrollToBottom(): void {
  if (!editor) {
    scrollToBottomAfterCreate = true
    stickToBottom = true
    return
  }
  editor.setScrollTop(editor.getScrollHeight())
  stickToBottom = true
}

function scrollToBottomIfSticky(): void {
  if (!stickToBottom) return
  scrollToBottom()
}

defineExpose({
  openFind,
  getScrollTop,
  setScrollTop,
  getLineHeight,
  isNearBottom,
  hasVerticalScroll,
  scrollToBottom,
  scrollToBottomIfSticky,
})

watch(value, (next) => {
  if (!model) return
  if (model.getValue() !== next) {
    const shouldStickToBottom = stickToBottom
    model.setValue(next)
    if (shouldStickToBottom) scrollToBottom()
  }
})

watch(theme, () => {
  monaco?.editor.setTheme(editorTheme())
})

onMounted(() => {
  createEditor()
})

onBeforeUnmount(() => {
  scrollDisposable?.dispose()
  editor?.dispose()
  model?.dispose()
  scrollDisposable = null
  editor = null
  model = null
})
</script>

<style scoped>
.log-editor :deep(.monaco-editor),
.log-editor :deep(.monaco-editor-background),
.log-editor :deep(.monaco-editor .margin) {
  background-color: hsl(var(--b1));
}
</style>
