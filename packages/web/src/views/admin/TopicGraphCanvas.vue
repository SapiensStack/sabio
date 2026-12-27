<template>
  <div ref="container" class="w-full h-full overflow-hidden relative bg-base-200">
    <svg ref="svgEl" class="w-full h-full">
      <defs></defs>
      <g ref="gEl" />
    </svg>
    <!-- 空状态提示 -->
    <div
      v-if="!nodes.length"
      class="absolute inset-0 flex items-center justify-center text-base-content/40 text-sm"
    >
      暂无 Topic 数据
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch, computed, onMounted, onBeforeUnmount, nextTick } from 'vue'
import * as d3Force from 'd3-force'
import * as d3Zoom from 'd3-zoom'
import * as d3Selection from 'd3-selection'
import * as d3Scale from 'd3-scale'
import type { TopicNode, TopicEdge } from '@/types'

// ── Props & Emits ─────────────────────────────────────────────────────────

interface SimilarityBand { min: number; max: number }
interface SimilarityBands {
  sameEvent:     SimilarityBand
  highlyRelated: SimilarityBand
  mediumRelated: SimilarityBand
  weaklyRelated: SimilarityBand
  unrelated:     SimilarityBand
}

const props = defineProps<{
  nodes:      TopicNode[]
  edges:      TopicEdge[]
  bands?:     SimilarityBands
  minWeight?: number   // 边过滤阈值，低于此权重的边不渲染
}>()

// 当前档位阈値（加载前使用默认值）
const thresholds = computed(() => ({
  sameEvent:     props.bands?.sameEvent.min     ?? 0.9,
  highlyRelated: props.bands?.highlyRelated.min ?? 0.7,
  mediumRelated: props.bands?.mediumRelated.min ?? 0.4,
}))

const emit = defineEmits<{
  (e: 'node-click',   node: TopicNode): void
  (e: 'node-deselect'): void
}>()

// ── Refs ──────────────────────────────────────────────────────────────────

const container = ref<HTMLDivElement | null>(null)
const svgEl     = ref<SVGSVGElement | null>(null)
const gEl       = ref<SVGGElement | null>(null)

// ── D3 Simulation ──────────────────────────────────────────────────────────

type SimNode = TopicNode & d3Force.SimulationNodeDatum
type SimEdge = {
  source: SimNode | string
  target: SimNode | string
  weight: number
  relation: string
}

let simulation: d3Force.Simulation<SimNode, SimEdge> | null = null
let resizeObserver: ResizeObserver | null = null
// 保留全量边选择集，用于 minWeight 变化时只更新显隐
let linkSelRef: d3Selection.Selection<SVGLineElement, SimEdge, SVGGElement, unknown> | null = null
let edgeLabelSelRef: d3Selection.Selection<SVGTextElement, SimEdge, SVGGElement, unknown> | null = null
let nodeSelRef: d3Selection.Selection<SVGGElement, SimNode, SVGGElement, unknown> | null = null
let neighborMapRef: Map<string, Set<string>> = new Map()
// 当前拾取的节点 id
let selectedNodeId: string | null = null
// 当前缩放比，用于节点边框粗细补偿
let currentZoomK = 1

// ── Visual encoding helpers ───────────────────────────────────────────────

// 四个档位：≥0.9 同一件事(紫)、≥0.7 强关联(蓝)、≥0.4 中等(灰)、<0.4 弱(浅灰虚线)
function edgeColor(w: number): string {
  const t = thresholds.value
  return w >= t.sameEvent ? '#a855f7' : w >= t.highlyRelated ? '#4f87ff' : w >= t.mediumRelated ? '#94a3b8' : '#cbd5e1'
}

function edgeWidth(w: number): number {
  return w >= thresholds.value.sameEvent ? 2.5 : 1 + w * 2
}

function edgeDash(w: number): string {
  return w < thresholds.value.mediumRelated ? '4,4' : 'none'
}

function linkDistance(d: SimEdge): number {
  return 80 + (1 - d.weight) * 320
}

function truncateTitle(title: string, maxLen = 12): string {
  return title.length > maxLen ? title.slice(0, maxLen) + '…' : title
}

// ── Build / Rebuild graph ─────────────────────────────────────────────────

function buildGraph(): void {
  if (!svgEl.value || !gEl.value) return

  const width  = svgEl.value.clientWidth  || 800
  const height = svgEl.value.clientHeight || 600

  const svg = d3Selection.select(svgEl.value)
  const g   = d3Selection.select(gEl.value)

  // Clear previous content
  g.selectAll('*').remove()
  selectedNodeId = null

  if (!props.nodes.length) return

  // Deep clone to avoid mutating props
  const simNodes: SimNode[] = props.nodes.map(n => ({ ...n }))
  const nodeById = new Map(simNodes.map(n => [n.id, n]))

  // 去重：只保留 fromId < toId 的一条无向边（全量，不按权重过滤）
  // 这批边全部参与 simulation 物理模拟，保证节点布局稳定
  const seenEdges = new Set<string>()
  const simEdges: SimEdge[] = props.edges
    .filter(e => {
      const sid = typeof e.source === 'string' ? e.source : (e.source as TopicNode).id
      const tid = typeof e.target === 'string' ? e.target : (e.target as TopicNode).id
      if (!nodeById.has(sid) || !nodeById.has(tid)) return false
      const key = sid < tid ? `${sid}|${tid}` : `${tid}|${sid}`
      if (seenEdges.has(key)) return false
      seenEdges.add(key)
      return true
    })
    .map(e => ({
      source:   typeof e.source === 'string' ? e.source : (e.source as TopicNode).id,
      target:   typeof e.target === 'string' ? e.target : (e.target as TopicNode).id,
      weight:   e.weight,
      relation: e.relation,
    }))

  const maxCount = Math.max(1, ...simNodes.map(n => n.messageCount))
  const nodeRadius = d3Scale.scaleSqrt().domain([1, maxCount]).range([8, 28])

  // ── Simulation ───────────────────────────────────────────────────────────
  if (simulation) simulation.stop()

  simulation = d3Force.forceSimulation<SimNode, SimEdge>(simNodes)
    .force('link', d3Force.forceLink<SimNode, SimEdge>(simEdges)
      .id(d => d.id)
      .distance(linkDistance)
      .strength(d => d.weight))
    .force('charge', d3Force.forceManyBody().strength(-400))
    .force('center', d3Force.forceCenter(width / 2, height / 2))
    .force('collision', d3Force.forceCollide<SimNode>(d => nodeRadius(d.messageCount) + 6))

  // ── Edges（无向，无箭头）——全量边都画，用 display 控制过滤显隐 ─────
  const minW = props.minWeight ?? 0.1
  linkSelRef = g.append('g')
    .attr('class', 'links')
    .selectAll<SVGLineElement, SimEdge>('line')
    .data(simEdges)
    .join('line')
    .attr('stroke', d => edgeColor(d.weight))
    .attr('stroke-width', d => edgeWidth(d.weight))
    .attr('stroke-opacity', 0.6)
    .attr('stroke-dasharray', d => edgeDash(d.weight))
    .attr('display', d => d.weight >= minW ? null : 'none')

  const linkSel = linkSelRef

  // ── Edge weight labels：仅强关联以上显示 ──────────────────────────────────
  edgeLabelSelRef = g.append('g')
    .attr('class', 'edge-labels')
    .selectAll<SVGTextElement, SimEdge>('text')
    .data(simEdges)
    .join('text')
    .attr('text-anchor', 'middle')
    .attr('font-size', '10px')
    .attr('fill', d => edgeColor(d.weight))
    .attr('pointer-events', 'none')
    .attr('dy', -4)
    .text(d => d.weight.toFixed(2))
    .attr('display', d => d.weight >= thresholds.value.highlyRelated && d.weight >= minW ? null : 'none')

  // ── Nodes ─────────────────────────────────────────────────────────────────
  const nodeSel = g.append('g')
    .attr('class', 'nodes')
    .selectAll<SVGGElement, SimNode>('g')
    .data(simNodes)
    .join('g')
    .attr('class', 'node cursor-pointer')

  nodeSel.append('circle')
    .attr('r', d => nodeRadius(d.messageCount))
    .attr('fill', '#4f87ff')
    .attr('stroke', '#2563eb')
    .attr('stroke-width', 1.5)
    .append('title')
    .text(d => d.title)

  nodeSel.append('text')
    .attr('text-anchor', 'middle')
    .attr('dy', d => nodeRadius(d.messageCount) + 14)
    .attr('font-size', '11px')
    .attr('fill', 'currentColor')
    .attr('pointer-events', 'none')
    .text(d => truncateTitle(d.title))
    .append('title')
    .text(d => d.title)

  // ── Hover 高亮：hover 节点时 dim 非邻居 ──────────────────────────────────
  const neighborMap = new Map<string, Set<string>>()
  for (const e of simEdges) {
    const s = typeof e.source === 'string' ? e.source : (e.source as SimNode).id
    const t = typeof e.target === 'string' ? e.target : (e.target as SimNode).id
    if (!neighborMap.has(s)) neighborMap.set(s, new Set())
    if (!neighborMap.has(t)) neighborMap.set(t, new Set())
    neighborMap.get(s)!.add(t)
    neighborMap.get(t)!.add(s)
  }

  // 保存引用，给拾取态和 updateVisibility 使用
  nodeSelRef     = nodeSel
  neighborMapRef = neighborMap

  // 将 dim 操作抽象为内部函数
  function applyFocus(focusId: string): void {
    const neighbors = neighborMap.get(focusId) ?? new Set()
    nodeSel.attr('opacity', (n: SimNode) => (n.id === focusId || neighbors.has(n.id)) ? 1 : 0.15)
    linkSel.attr('stroke-opacity', (e: SimEdge) => {
      const s = typeof e.source === 'string' ? e.source : (e.source as SimNode).id
      const t = typeof e.target === 'string' ? e.target : (e.target as SimNode).id
      return (s === focusId || t === focusId) ? 0.9 : 0.05
    })
    edgeLabelSelRef?.attr('opacity', (e: SimEdge) => {
      const s = typeof e.source === 'string' ? e.source : (e.source as SimNode).id
      const t = typeof e.target === 'string' ? e.target : (e.target as SimNode).id
      return (s === focusId || t === focusId) ? 1 : 0
    })
  }

  function clearFocus(): void {
    nodeSel.attr('opacity', 1)
    linkSel.attr('stroke-opacity', 0.6)
    edgeLabelSelRef?.attr('opacity', 1)
  }

  nodeSel
    .on('mouseenter', (_event, d) => {
      // 有拾取态时 hover 不覆盖
      if (selectedNodeId) return
      applyFocus(d.id)
    })
    .on('mouseleave', () => {
      if (selectedNodeId) return
      clearFocus()
    })
    .on('click', (event, d) => {
      event.stopPropagation()
      if (selectedNodeId === d.id) {
        // 再次点击同一节点：取消拾取
        selectedNodeId = null
        clearFocus()
        nodeSel.select('circle').attr('stroke', '#2563eb').attr('stroke-width', 1.5 / currentZoomK)
        emit('node-deselect')
      } else {
        // 取消上一个拾取态的描边
        nodeSel.select('circle').attr('stroke', '#2563eb').attr('stroke-width', 1.5 / currentZoomK)
        selectedNodeId = d.id
        applyFocus(d.id)
        // 选中节点加圆环高亮
        d3Selection.select(event.currentTarget as SVGGElement)
          .select('circle')
          .attr('stroke', '#f59e0b')
          .attr('stroke-width', 3 / currentZoomK)
      }
      emit('node-click', d)
    })

  // 点击背景取消拾取态
  svg.on('click', () => {
    if (!selectedNodeId) return
    selectedNodeId = null
    clearFocus()
    nodeSel.select('circle').attr('stroke', '#2563eb').attr('stroke-width', 1.5 / currentZoomK)
    emit('node-deselect')
  })

  // ── Zoom ─────────────────────────────────────────────────────────────────
  // 节点标题文字和边权重标签的基准字号（px）
  const BASE_NODE_FONT  = 11
  const BASE_EDGE_FONT  = 10

  const zoom = d3Zoom.zoom<SVGSVGElement, unknown>()
    .scaleExtent([0.15, 4])
    .on('zoom', (event: d3Zoom.D3ZoomEvent<SVGSVGElement, unknown>) => {
      g.attr('transform', event.transform.toString())
      const k = event.transform.k
      currentZoomK = k
      // 反向缩放文字，使视觉大小保持不变
      nodeSel.selectAll<SVGTextElement, SimNode>('text')
        .attr('font-size', `${BASE_NODE_FONT / k}px`)
        .attr('dy', (d: SimNode) => (nodeRadius(d.messageCount) + 14) / k)
      edgeLabelSelRef
        ?.attr('font-size', `${BASE_EDGE_FONT / k}px`)
      // 反向缩放线宽，使边的视觉粗细保持不变
      linkSelRef
        ?.attr('stroke-width', (d: SimEdge) => edgeWidth(d.weight) / k)
      // 反向缩放节点圆边框，选中态和默认态分别处理
      nodeSel.selectAll<SVGCircleElement, SimNode>('circle')
        .attr('stroke-width', function() {
          const isSelected = (d3Selection.select(this.parentNode as SVGGElement).datum() as SimNode).id === selectedNodeId
          return (isSelected ? 3 : 1.5) / k
        })
    })

  svg.call(zoom)

  // ── Tick ──────────────────────────────────────────────────────────────────
  const edgeLabelSel = g.select<SVGGElement>('.edge-labels')
    .selectAll<SVGTextElement, SimEdge>('text')

  simulation.on('tick', () => {
    linkSel
      .attr('x1', d => (d.source as SimNode).x ?? 0)
      .attr('y1', d => (d.source as SimNode).y ?? 0)
      .attr('x2', d => (d.target as SimNode).x ?? 0)
      .attr('y2', d => (d.target as SimNode).y ?? 0)

    edgeLabelSel
      .attr('x', d => (((d.source as SimNode).x ?? 0) + ((d.target as SimNode).x ?? 0)) / 2)
      .attr('y', d => (((d.source as SimNode).y ?? 0) + ((d.target as SimNode).y ?? 0)) / 2)

    nodeSel.attr('transform', d => `translate(${d.x ?? 0},${d.y ?? 0})`)
  })
}

// ── 更新边的显隐（不重建 simulation）────────────────────────────────

function updateVisibility(): void {
  const minW = props.minWeight ?? 0.1
  linkSelRef?.attr('display', (d: SimEdge) => d.weight >= minW ? null : 'none')
  edgeLabelSelRef?.attr('display', (d: SimEdge) =>
    d.weight >= thresholds.value.highlyRelated && d.weight >= minW ? null : 'none'
  )
}

// ── Expose simulation restart for parent ─────────────────────────────

defineExpose({
  restartSimulation(alpha = 0.1): void {
    simulation?.alpha(alpha).restart()
  },
})

// ── Lifecycle ─────────────────────────────────────────────────────────────

onMounted(async () => {
  await nextTick()
  buildGraph()

  resizeObserver = new ResizeObserver(() => {
    buildGraph()
  })
  if (container.value) {
    resizeObserver.observe(container.value)
  }
})

onBeforeUnmount(() => {
  simulation?.stop()
  resizeObserver?.disconnect()
})

// nodes/edges 变化时重建整个图（包含 simulation）
watch([() => props.nodes, () => props.edges], () => {
  buildGraph()
}, { deep: true })

// minWeight 变化时只更新显隐，不重建 simulation
watch(() => props.minWeight, () => {
  updateVisibility()
})
</script>
