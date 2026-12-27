<template>
  <div class="flex flex-col h-full overflow-hidden">

    <!-- 标题 + 筛选栏（固定，不随内容滚动）-->
    <div class="px-6 pt-6 pb-0 shrink-0">
    <div class="flex items-center justify-between mb-2">
      <h1 class="text-xl font-bold">{{ t('toolMarket.title') }}</h1>
      <button class="btn btn-primary btn-sm gap-1" @click="openMcpModal(null)">
        <span class="text-lg leading-none">+</span> {{ t('toolMarket.addBtn') }}
      </button>
    </div>
    <p class="text-sm text-base-content/50 mb-4">
      {{ t('toolMarketExtra.subtitle') }}
    </p>
    <div class="card bg-base-100 shadow mb-4">
      <div class="card-body py-4">
        <div class="flex flex-wrap gap-3 items-end">
          <!-- 关键字 -->
          <div class="form-control">
            <label class="label label-text text-xs">{{ t('toolMarket.filterKeyword') }}</label>
            <input
              v-model="filterQ"
              type="text"
              class="input input-bordered input-sm w-52"
              :placeholder="t('toolMarket.filterKeywordPlaceholder')"
            />
          </div>
          <!-- 镜像名 -->
          <div class="form-control">
            <label class="label label-text text-xs">{{ t('toolMarketExtra.colImageName') }}</label>
            <select v-model="filterImageName" class="select select-bordered select-sm w-56">
              <option value="">{{ t('toolMarketExtra.filterAll') }}</option>
              <option v-for="n in filterOptions.imageNames" :key="n" :value="n">{{ n }}</option>
            </select>
          </div>
          <!-- Tag -->
          <div class="form-control">
            <label class="label label-text text-xs">Tag</label>
            <select v-model="filterImageTag" class="select select-bordered select-sm w-56">
              <option value="">{{ t('toolMarketExtra.filterAll') }}</option>
              <option v-for="t in filterOptions.imageTags" :key="t" :value="t">{{ t }}</option>
            </select>
          </div>
          <!-- 来源 -->
          <div class="form-control">
            <label class="label label-text text-xs">{{ t('toolMarketExtra.filterSource') }}</label>
            <select v-model="filterSource" class="select select-bordered select-sm w-40">
              <option value="">{{ t('toolMarketExtra.filterAll') }}</option>
              <option value="agno">agno</option>
              <option value="mcp">mcp</option>
              <option value="custom">custom</option>
            </select>
          </div>
          <!-- agno 版本 -->
          <div class="form-control">
            <label class="label label-text text-xs">{{ t('toolMarketExtra.filterAgnoVersion') }}</label>
            <select v-model="filterAgnoVersion" class="select select-bordered select-sm w-56">
              <option value="">{{ t('toolMarketExtra.filterAll') }}</option>
              <option v-for="v in filterOptions.agnoVersions" :key="v" :value="v">{{ v }}</option>
            </select>
          </div>
          <button class="btn btn-primary btn-sm" @click="onFilter">{{ t('common.search') }}</button>
          <button class="btn btn-ghost btn-sm" @click="resetFilter">{{ t('common.reset') }}</button>
        </div>
      </div>
    </div>
    </div><!-- end sticky filter -->

    <!-- 可滚动内容区 -->
    <div class="flex-1 overflow-y-auto px-6 pb-6">

    <!-- 统计信息 -->
    <div v-if="!loading && toolkits.length > 0" class="text-sm text-base-content/50 mb-4">
      {{ t('toolMarketExtra.totalSummary', { toolkits: toolkits.length, functions: totalFunctions }) }}
    </div>

    <!-- 加载中 -->
    <div v-if="loading" class="flex justify-center py-16">
      <span class="loading loading-spinner loading-md"></span>
    </div>

    <!-- 空状态 -->
    <div
      v-else-if="toolkits.length === 0"
      class="text-center py-16 text-base-content/40 border border-dashed border-base-300 rounded-xl"
    >
      {{ t('toolMarketExtra.noData') }}
    </div>

    <!-- toolkit 大卡片列表 -->
    <div v-else class="space-y-4">
      <div
        v-for="tk in toolkits"
        :key="tk.id"
        class="card bg-base-100 shadow-sm"
        :class="{ 'opacity-50': !tk.enabled }"
      >
        <div class="card-body p-5">
          <!-- toolkit 头部 -->
          <div class="flex items-center justify-between gap-3 mb-3">
            <div class="flex items-center gap-2 min-w-0">
              <span class="text-base font-semibold truncate">{{ tk.name }}</span>
              <span :class="tk.source === 'mcp' ? 'badge-warning' : tk.source === 'agno' ? 'badge-info' : 'badge-ghost'" class="badge badge-sm shrink-0">{{ tk.source }}</span>
              <span class="badge badge-ghost badge-sm shrink-0">{{ t('toolMarketExtra.toolkitFnCount', { count: tk.functions.length }) }}</span>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              <button v-if="tk.source === 'mcp'"
                class="btn btn-ghost btn-xs"
                :disabled="!tk.server_id || tk.scan_status?.status === 'running'"
                @click="openMcpScanModal(tk)"
              >{{ t('toolMarketExtra.scanBtn') }}</button>
              <button v-if="tk.source === 'mcp'"
                class="btn btn-ghost btn-xs"
                @click="openMcpModal(tk.id)"
              >{{ t('toolMarketExtra.updateBtn') }}</button>
              <button
                class="btn btn-ghost btn-xs"
                @click="openSupport('toolkit', tk.id, tk.name, tk.source)"
              >{{ t('toolMarketExtra.supportBtn') }}</button>
              <span :class="tk.enabled ? 'text-success' : 'text-base-content/40'" class="text-xs">
                {{ tk.enabled ? t('toolMarketExtra.enabledStatus') : t('toolMarketExtra.disabledStatus') }}
              </span>
              <button
                class="btn btn-xs"
                :class="tk.enabled ? 'btn-ghost text-error' : 'btn-ghost text-success'"
                :disabled="!tk.enabled && tk.missing_deps.length > 0"
                :title="!tk.enabled && tk.missing_deps.length > 0 ? t('toolMarketExtra.missingDepsHint') : ''"
                @click="toggleToolkit(tk)"
              >{{ tk.enabled ? t('toolMarketExtra.disableBtn') : t('toolMarketExtra.enableBtn') }}</button>
            </div>
          </div>

          <!-- toolkit 描述 -->
          <p v-if="tk.description" class="text-xs text-base-content/50 mb-2">{{ tk.description }}</p>

          <!-- 缺失依赖警告 -->
          <div v-if="tk.missing_deps.length" class="flex items-center gap-2 bg-warning/10 border border-warning/30 rounded-lg px-3 py-1.5 mb-3 text-xs">
            <AlertTriangle :size="14" class="text-warning shrink-0" />
            <!-- 有 functions：运行时可能报错 -->
            <span v-if="tk.functions.length" class="text-base-content/70">{{ t('toolMarketExtra.missingDepsNoFn') }}</span>
            <!-- 无 functions：依赖缺失导致工具包加载失败 -->
            <span v-else class="text-base-content/70">{{ t('toolMarketExtra.missingDepsWithFn') }}</span>
            <span
              v-for="dep in tk.missing_deps"
              :key="dep"
              class="font-mono bg-base-200 rounded px-1 py-0.5 mr-0.5"
            >{{ dep }}</span>
          </div>

          <div v-if="tk.scan_status?.status === 'failed'" class="flex items-start gap-2 bg-error/10 border border-error/30 rounded-lg px-3 py-2 mb-3 text-xs">
            <AlertTriangle :size="14" class="text-error shrink-0 mt-0.5" />
            <div class="min-w-0">
              <div class="font-semibold text-error">{{ t('toolMarketExtra.scanFailed') }}</div>
              <div class="text-base-content/70 break-words">{{ tk.scan_status.error_message || t('toolMarketExtra.scanFailedFallback') }}</div>
            </div>
          </div>
          <div v-else-if="tk.scan_status?.status === 'running'" class="flex items-center gap-2 bg-info/10 border border-info/30 rounded-lg px-3 py-2 mb-3 text-xs">
            <span class="loading loading-spinner loading-xs"></span>
            <span class="text-base-content/70">{{ t('toolMarketExtra.scanRunning') }}</span>
          </div>

          <!-- function 小卡片 -->
          <div v-if="tk.functions.length > 0" class="flex flex-wrap gap-2">
            <div
              v-for="fn in tk.functions"
              :key="fn.id"
              class="border border-base-300 rounded-lg p-3 w-[calc(16.666%-0.5rem)] flex flex-col gap-1.5"
              :class="{ 'opacity-40': !tk.enabled || !fn.enabled }"
            >
              <div class="flex items-start justify-between gap-1">
                <div class="flex items-center gap-1 min-w-0">
                  <span class="font-mono text-xs font-semibold leading-tight break-all">{{ fn.name }}</span>
                  <span :class="fn.source === 'mcp' ? 'badge-warning' : fn.source === 'agno' ? 'badge-info' : 'badge-ghost'" class="badge badge-xs shrink-0">{{ fn.source }}</span>
                </div>
                <span :class="fn.enabled ? 'text-success' : 'text-base-content/30'" class="text-xs shrink-0 mt-0.5">
                  {{ fn.enabled ? '●' : '○' }}
                </span>
              </div>
              <p class="text-xs text-base-content/60 leading-snug line-clamp-3 flex-1">
                {{ fn.description || '—' }}
              </p>
              <div class="flex items-center justify-between mt-1">
                <button
                  class="btn btn-ghost btn-xs px-1 text-xs"
                  @click="openSupport('function', fn.id, fn.name)"
                >{{ t('toolMarketExtra.supportBtn') }}</button>
                <button
                  class="btn btn-ghost btn-xs px-1 text-xs"
                  :class="fn.enabled ? 'text-error' : 'text-success'"
                  :disabled="!tk.enabled || (!fn.enabled && tk.missing_deps.length > 0)"
                  :title="!fn.enabled && tk.missing_deps.length > 0 ? t('toolMarketExtra.parentMissingDepsHint') : ''"
                  @click="toggleFunction(fn)"
                >{{ fn.enabled ? t('toolMarketExtra.disableBtn') : t('toolMarketExtra.enableBtn') }}</button>
              </div>
            </div>
          </div>

          <!-- 没有 function：根据原因展示 -->
          <template v-else>
            <!-- 无缺失依赖但 function 为空：动态注册类（如 MCPTools） -->
            <div v-if="!tk.missing_deps.length" class="flex items-center gap-2 bg-warning/10 border border-warning/30 rounded-lg px-3 py-2">
              <AlertTriangle :size="16" class="text-warning shrink-0" />
              <div class="text-xs font-semibold text-warning">{{ t('toolMarketExtra.dynamicFnNote') }}</div>
            </div>
            <!-- 有缺失依赖且 function 为空：上面已有警告条，这里不需要重复展示 -->
          </template>
        </div>
      </div>
    </div>

    <!-- 支持列表弹层 -->
    <dialog ref="supportDialog" class="modal">
      <div class="modal-box w-auto min-w-[480px] max-w-2xl">
        <h3 class="font-bold text-base mb-4">{{ t('toolMarketExtra.supportTitle', { name: supportTitle }) }}</h3>
        <div v-if="supportLoading" class="flex justify-center py-8">
          <span class="loading loading-spinner loading-sm"></span>
        </div>
        <div v-else-if="!supportData" class="text-sm text-base-content/40 py-4 text-center">{{ t('toolMarketExtra.supportNoData') }}</div>
        <div v-else>
          <!-- agno 来源：镜像版本列表 -->
          <template v-if="supportData.source === 'agno'">
            <div v-if="!supportData.rows.length" class="text-sm text-base-content/40 py-4 text-center">{{ t('toolMarketExtra.supportNoRows') }}</div>
            <AdminTable v-else max-height="50vh" table-class="table table-sm">
              <thead>
                <tr class="text-xs text-base-content/50">
                  <th>{{ t('toolMarketExtra.colImageName') }}</th><th>Tag</th><th>{{ t('toolMarketExtra.colAgnoVersion') }}</th><th>{{ t('toolMarketExtra.colMissingDeps') }}</th><th>{{ t('toolMarketExtra.colFirstReport') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(row, i) in supportData.rows" :key="i" class="hover">
                  <td class="font-mono text-xs">{{ row.image_name }}</td>
                  <td class="font-mono text-xs">{{ row.image_tag }}</td>
                  <td class="font-mono text-xs">{{ row.agno_version }}</td>
                  <td class="text-xs">
                    <span v-if="!row.missing_deps?.length" class="text-success">—</span>
                    <span v-else class="text-warning font-mono">{{ row.missing_deps.join(', ') }}</span>
                  </td>
                  <td class="text-xs text-base-content/60">{{ formatTime(row.reported_at) }}</td>
                </tr>
              </tbody>
            </AdminTable>
          </template>
          <!-- mcp 来源：MCP Server 列表 -->
          <template v-else-if="supportData.source === 'mcp'">
            <div v-if="!supportData.rows.length" class="text-sm text-base-content/40 py-4 text-center">{{ t('toolMarketExtra.supportNoServers') }}</div>
            <AdminTable v-else max-height="50vh" table-class="table table-sm">
              <thead>
                <tr class="text-xs text-base-content/50">
                  <th>{{ t('toolMarketExtra.colVersion') }}</th><th>{{ t('toolMarketExtra.colTransport') }}</th><th>{{ t('toolMarketExtra.colUrl') }}</th><th>{{ t('toolMarketExtra.colScanStatus') }}</th><th>{{ t('toolMarketExtra.colFirstLinked') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(row, i) in supportData.rows" :key="i" class="hover">
                  <td class="font-mono text-xs">{{ row.version || '—' }}</td>
                  <td><span class="badge badge-ghost badge-xs">{{ row.transport }}</span></td>
                  <td class="font-mono text-xs max-w-[200px] truncate">{{ row.url || '—' }}</td>
                  <td class="text-xs min-w-40">
                    <div v-if="row.scan_status?.status === 'failed'" class="text-error">
                      <div class="font-semibold">{{ t('toolMarketExtra.scanFailed') }}</div>
                      <details class="mt-1">
                        <summary class="cursor-pointer text-error/80">{{ row.scan_status.error_message || t('toolMarketExtra.scanFailedFallback') }}</summary>
                        <pre class="mt-2 max-w-md max-h-40 overflow-auto whitespace-pre-wrap rounded bg-base-200 p-2 text-[11px] text-base-content/70">{{ row.scan_status.error_detail || row.scan_status.error_message }}</pre>
                      </details>
                    </div>
                    <span v-else-if="row.scan_status?.status === 'running'" class="badge badge-info badge-xs">{{ t('toolMarketExtra.scanRunningShort') }}</span>
                    <span v-else-if="row.scan_status?.status === 'success'" class="badge badge-success badge-xs">{{ t('toolMarketExtra.scanSuccessShort') }}</span>
                    <span v-else class="text-base-content/40">—</span>
                  </td>
                  <td class="text-xs text-base-content/60">{{ formatTime(row.reported_at) }}</td>
                </tr>
              </tbody>
            </AdminTable>
          </template>
        </div>
        <div class="modal-action">
          <button class="btn btn-sm" @click="closeSupport">{{ t('toolMarketExtra.closeBtn') }}</button>
        </div>
      </div>
      <div class="modal-backdrop" @click="closeSupport"></div>
    </dialog>

    <!-- MCP Server 手动扫描弹层 -->
    <dialog ref="mcpScanDialog" class="modal">
      <div class="modal-box max-w-2xl">
        <h3 class="font-bold text-base mb-2">{{ t('toolMarketExtra.mcpScanTitle') }}</h3>
        <p class="text-xs text-base-content/50 mb-5">{{ t('toolMarketExtra.mcpScanSubtitle') }}</p>

        <div v-if="mcpScanForm.serverId" class="space-y-4">
          <div class="rounded-lg bg-base-200/70 px-3 py-2 text-xs">
            <div class="flex items-center gap-2 min-w-0">
              <span class="font-semibold truncate">{{ mcpScanForm.toolkitName }}</span>
              <span class="badge badge-ghost badge-xs shrink-0">{{ mcpScanForm.transport }}</span>
            </div>
            <div class="font-mono text-base-content/60 truncate mt-1">{{ mcpScanForm.url || '—' }}</div>
          </div>

          <div class="form-control">
            <label class="label label-text text-xs">
              {{ t('toolMarketExtra.scanEnvLabel') }}
              <span class="text-xs text-base-content/40 ml-1">{{ t('toolMarketExtra.scanEnvHint') }}</span>
            </label>
            <div v-if="mcpScanForm.env_vars.length" class="mb-2">
              <AdminTable max-height="18rem" table-class="table table-sm">
                <thead>
                  <tr class="text-xs text-base-content/50">
                    <th class="w-32">{{ t('toolMarketExtra.colEnvKey') }}</th>
                    <th>{{ t('toolMarketExtra.colEnvValue') }}</th>
                    <th class="w-16 text-center">{{ t('toolMarketExtra.colEnvSecret') }}</th>
                    <th class="w-24 text-center">{{ t('toolMarketExtra.colEnvDynamic') }}</th>
                    <th class="w-12"></th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(ev, i) in mcpScanForm.env_vars" :key="i">
                    <td><input v-model="ev.key" type="text" class="input input-bordered input-xs w-full font-mono" placeholder="KEY" autocomplete="off" /></td>
                    <td>
                      <select v-if="ev.dynamic" v-model="ev.dynamic" class="select select-bordered select-xs w-full">
                        <option v-for="key in presetEnvVarKeys" :key="key" :value="key">{{ key }}</option>
                      </select>
                      <input v-else v-model="ev.value" :type="ev.secret ? 'password' : 'text'" class="input input-bordered input-xs w-full font-mono" placeholder="value" :autocomplete="ev.secret ? 'new-password' : 'off'" />
                    </td>
                    <td class="text-center"><input v-model="ev.secret" type="checkbox" class="checkbox checkbox-xs" :disabled="!!ev.dynamic" /></td>
                    <td class="text-center">
                      <input type="checkbox" class="checkbox checkbox-xs" :checked="!!ev.dynamic"
                        @change="toggleEnvDynamic(ev)" />
                    </td>
                    <td><button class="btn btn-ghost btn-xs text-error whitespace-nowrap" @click="mcpScanForm.env_vars.splice(i,1)">{{ t('toolMarketExtra.deleteEnv') }}</button></td>
                  </tr>
                </tbody>
              </AdminTable>
            </div>
            <button class="btn btn-ghost btn-sm gap-1 w-fit" @click="mcpScanForm.env_vars.push({key:'',value:'',secret:false,dynamic:''})">
              <span class="text-lg leading-none">+</span> {{ t('toolMarketExtra.addEnv') }}
            </button>
          </div>
        </div>

        <div v-if="mcpScanError" class="text-xs text-error mt-3">{{ mcpScanError }}</div>

        <div class="modal-action">
          <button class="btn btn-ghost btn-sm" @click="closeMcpScanModal">{{ t('common.cancel') }}</button>
          <button class="btn btn-primary btn-sm" :class="{ loading: mcpScanning }" :disabled="mcpScanning || !mcpScanForm.serverId" @click="runMcpScan">
            {{ t('toolMarketExtra.scanNowBtn') }}
          </button>
        </div>
      </div>
      <div class="modal-backdrop" @click="closeMcpScanModal"></div>
    </dialog>

    <!-- MCP Server 新增/更新弹层 -->
    <dialog ref="mcpDialog" class="modal">
      <div class="modal-box max-w-2xl">
        <h3 class="font-bold text-base mb-5">{{ mcpForm.toolkitId ? t('toolMarketExtra.mcpEditTitle') : t('toolMarketExtra.mcpAddTitle') }}</h3>

        <div class="space-y-4">
          <!-- 名称（更新模式只读） -->
          <div class="form-control">
            <label class="label label-text text-xs">{{ t('toolMarketExtra.nameLabel') }} <span class="text-error">*</span></label>
            <input v-model="mcpForm.name" type="text" class="input input-bordered input-sm" :placeholder="t('toolMarketExtra.namePlaceholder')" autocomplete="off" />
          </div>
          <!-- 描述 -->
          <div class="form-control">
            <label class="label label-text text-xs">{{ t('toolMarketExtra.descLabel') }}</label>
            <input v-model="mcpForm.description" type="text" class="input input-bordered input-sm" :placeholder="t('toolMarketExtra.descPlaceholder')" autocomplete="off" />
          </div>
          <!-- 连接方式 -->
          <div class="form-control">
            <label class="label label-text text-xs">{{ t('toolMarketExtra.transportLabel') }} <span class="text-error">*</span></label>
            <select v-model="mcpForm.transport" class="select select-bordered select-sm">
              <option value="sse">SSE（HTTP）</option>
              <option value="streamable-http">Streamable HTTP</option>
            </select>
          </div>
          <!-- URL -->
          <div class="form-control">
            <label class="label label-text text-xs">Server URL <span class="text-error">*</span></label>
            <input v-model="mcpForm.url" type="text" class="input input-bordered input-sm font-mono" placeholder="http://localhost:8080/mcp" autocomplete="off" />
          </div>
          <!-- 版本号 -->
          <div class="form-control">
            <label class="label label-text text-xs">{{ t('toolMarketExtra.versionLabel') }}</label>
            <input v-model="mcpForm.version" type="text" class="input input-bordered input-sm" placeholder="v1.0.0" autocomplete="off" />
          </div>

          <!-- 环境变量 -->
          <div class="form-control">
            <label class="label label-text text-xs">{{ t('toolMarketExtra.envLabel') }} <span class="text-xs text-base-content/40 ml-1">{{ t('toolMarketExtra.envHint') }}</span></label>
            <div v-if="mcpForm.env_vars.length" class="mb-2">
              <AdminTable max-height="18rem" table-class="table table-sm">
                <thead>
                  <tr class="text-xs text-base-content/50">
                    <th class="w-32">{{ t('toolMarketExtra.colEnvKey') }}</th>
                    <th>{{ t('toolMarketExtra.colEnvValue') }}</th>
                    <th class="w-16 text-center">{{ t('toolMarketExtra.colEnvSecret') }}</th>
                    <th class="w-24 text-center">{{ t('toolMarketExtra.colEnvDynamic') }}</th>
                    <th class="w-12"></th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(ev, i) in mcpForm.env_vars" :key="i">
                    <td><input v-model="ev.key" type="text" class="input input-bordered input-xs w-full font-mono" placeholder="KEY" autocomplete="off" /></td>
                    <td>
                      <!-- 动态注入开启：value 替换为预设变量下拉 -->
                      <select v-if="ev.dynamic" v-model="ev.dynamic" class="select select-bordered select-xs w-full">
                        <option v-for="key in presetEnvVarKeys" :key="key" :value="key">{{ key }}</option>
                      </select>
                      <input v-else v-model="ev.value" :type="ev.secret ? 'password' : 'text'" class="input input-bordered input-xs w-full font-mono" placeholder="value" :autocomplete="ev.secret ? 'new-password' : 'off'" />
                    </td>
                    <td class="text-center"><input v-model="ev.secret" type="checkbox" class="checkbox checkbox-xs" :disabled="!!ev.dynamic" /></td>
                    <td class="text-center">
                      <input type="checkbox" class="checkbox checkbox-xs" :checked="!!ev.dynamic"
                        @change="toggleEnvDynamic(ev)" />
                    </td>
                    <td><button class="btn btn-ghost btn-xs text-error whitespace-nowrap" @click="mcpForm.env_vars.splice(i,1)">{{ t('toolMarketExtra.deleteEnv') }}</button></td>
                  </tr>
                </tbody>
              </AdminTable>
            </div>
            <button class="btn btn-ghost btn-sm gap-1 w-fit" @click="mcpForm.env_vars.push({key:'',value:'',secret:false,dynamic:''})">
              <span class="text-lg leading-none">+</span> {{ t('toolMarketExtra.addEnv') }}
            </button>
          </div>

        </div>

        <div v-if="mcpSaveError" class="text-xs text-error mt-3">{{ mcpSaveError }}</div>

        <div class="modal-action">
          <button class="btn btn-ghost btn-sm" @click="closeMcpModal">{{ t('common.cancel') }}</button>
          <button class="btn btn-primary btn-sm" :class="{ loading: mcpSaving }" :disabled="mcpSaving" @click="saveMcpServer">{{ t('common.save') }}</button>
        </div>
      </div>
      <div class="modal-backdrop" @click="closeMcpModal"></div>
    </dialog>

    </div><!-- end scrollable -->
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { AlertTriangle } from 'lucide-vue-next'
import { adminApi } from '@/composables/api'
import { useApiError } from '@/composables/useApiError'
import { useToast } from '@/composables/useToast'
import AdminTable from '@/components/AdminTable.vue'
import { isEnvVarDynamic, type EnvVarDynamic } from '@/types'

// ── 类型 ──────────────────────────────────────────────────

interface ToolFunction {
  id: string
  name: string
  description: string
  enabled: boolean
  source: 'agno' | 'mcp' | 'custom'
}

interface Toolkit {
  id: string
  name: string
  description: string
  enabled: boolean
  source: 'agno' | 'mcp' | 'custom'
  server_id: string | null
  scan_status: McpScanStatus | null
  missing_deps: string[]
  functions: ToolFunction[]
}

interface FilterOptions {
  imageNames: string[]
  imageTags: string[]
  agnoVersions: string[]
}

interface AgnoSupportRow {
  image_name: string
  image_tag: string
  agno_version: string
  missing_deps: string[] | null
  reported_at: number
}

interface McpSupportRow {
  server_id: string
  toolkit_id: string
  name: string
  version: string
  transport: string
  command: string | null
  url: string | null
  reported_at: number
  scan_status: McpScanStatus | null
}

type SupportData =
  | { source: 'agno'; rows: AgnoSupportRow[] }
  | { source: 'mcp'; rows: McpSupportRow[] }

interface McpScanStatus {
  server_id: string
  status: 'idle' | 'running' | 'success' | 'failed'
  error_message: string | null
  error_detail: string | null
  started_at: number
  finished_at: number | null
}

interface McpEnvVar {
  key: string
  value: string
  secret: boolean
  dynamic: EnvVarDynamic
}

const presetEnvVarKeys = ref<string[]>([])

function normalizeMcpEnvVar(value: Partial<McpEnvVar>): McpEnvVar {
  return {
    key: typeof value.key === 'string' ? value.key : '',
    value: typeof value.value === 'string' ? value.value : '',
    secret: value.secret === true,
    dynamic: isEnvVarDynamic(value.dynamic) ? value.dynamic : '',
  }
}

interface McpExtraAction {
  label: string
  method: 'POST'
  url: string
}

interface McpFormState {
  toolkitId: string | null   // 非空=更新模式，null=新建模式
  name: string
  version: string
  description: string
  transport: 'sse' | 'streamable-http'
  url: string
  env_vars: McpEnvVar[]
  extraAction?: McpExtraAction
}

interface McpScanFormState {
  toolkitId: string
  toolkitName: string
  serverId: string
  transport: string
  url: string
  env_vars: McpEnvVar[]
}

// ── 状态 ──────────────────────────────────────────────────

const { t } = useI18n()
const { apiErrorMessage } = useApiError()
const toast = useToast()
const loading           = ref(true)
const toolkits          = ref<Toolkit[]>([])
const filterOptions     = ref<FilterOptions>({ imageNames: [], imageTags: [], agnoVersions: [] })
const filterQ           = ref('')
const filterSource      = ref('')
const filterImageName   = ref('')
const filterImageTag    = ref('')
const filterAgnoVersion = ref('')

const totalFunctions = computed(() => toolkits.value.reduce((sum, tk) => sum + tk.functions.length, 0))

// 支持列表弹层
const supportDialog  = ref<HTMLDialogElement>()
const supportLoading = ref(false)
const supportTitle   = ref('')
const supportData    = ref<SupportData | null>(null)

// MCP 弹层
const mcpDialog    = ref<HTMLDialogElement>()
const mcpSaving    = ref(false)
const mcpSaveError = ref('')
const mcpForm      = ref<McpFormState>(emptyMcpForm())

const mcpScanDialog = ref<HTMLDialogElement>()
const mcpScanning   = ref(false)
const mcpScanError  = ref('')
const mcpScanForm   = ref<McpScanFormState>(emptyMcpScanForm())

function emptyMcpForm(): McpFormState {
  return {
    toolkitId: null, name: '', version: '', description: '',
    transport: 'streamable-http', url: '',
    env_vars: [],
  }
}

function emptyMcpScanForm(): McpScanFormState {
  return {
    toolkitId: '',
    toolkitName: '',
    serverId: '',
    transport: '',
    url: '',
    env_vars: [],
  }
}

// ── 加载 ──────────────────────────────────────────────────

async function loadFilters() {
  try {
    filterOptions.value = await adminApi.get<FilterOptions>('/admin/agent-tools/filters')
  } catch { /* 忽略 */ }
}

async function loadToolkits() {
  loading.value = true
  try {
    const params = new URLSearchParams()
    if (filterQ.value.trim())    params.set('q',            filterQ.value.trim())
    if (filterSource.value)      params.set('source',       filterSource.value)
    if (filterImageName.value)   params.set('image_name',   filterImageName.value)
    if (filterImageTag.value)    params.set('image_tag',    filterImageTag.value)
    if (filterAgnoVersion.value) params.set('agno_version', filterAgnoVersion.value)
    const qs = params.toString()
    toolkits.value = await adminApi.get<Toolkit[]>(`/admin/agent-tools${qs ? `?${qs}` : ''}`)
  } finally {
    loading.value = false
  }
}

function onFilter() { loadToolkits() }

function resetFilter() {
  filterQ.value = ''; filterSource.value = ''; filterImageName.value = ''; filterImageTag.value = ''; filterAgnoVersion.value = ''
  loadToolkits()
}

// ── 启用 / 禁用 ───────────────────────────────────────────

async function toggleToolkit(tk: Toolkit) {
  const next = !tk.enabled
  await adminApi.put(`/admin/agent-toolkits/${tk.id}/enabled`, { enabled: next })
  tk.enabled = next
}

async function toggleFunction(fn: ToolFunction) {
  const next = !fn.enabled
  await adminApi.put(`/admin/agent-toolkit-functions/${fn.id}/enabled`, { enabled: next })
  fn.enabled = next
}

// ── 支持列表弹层 ──────────────────────────────────────────

async function openSupport(
  type: 'toolkit' | 'function',
  id: string,
  title: string,
  _source?: string,
) {
  supportTitle.value   = title
  supportData.value    = null
  supportLoading.value = true
  supportDialog.value?.showModal()
  try {
    const url = type === 'toolkit'
      ? `/admin/agent-tools/${id}/support`
      : `/admin/agent-toolkit-functions/${id}/support`
    supportData.value = await adminApi.get<SupportData>(url)
  } finally {
    supportLoading.value = false
  }
}

function closeSupport() { supportDialog.value?.close() }

// ── MCP 手动扫描弹层 ──────────────────────────────────────

async function openMcpScanModal(tk: Toolkit) {
  mcpScanError.value = ''
  mcpScanForm.value = emptyMcpScanForm()
  if (!tk.server_id) return

  const form = emptyMcpScanForm()
  form.toolkitId = tk.id
  form.toolkitName = tk.name
  form.serverId = tk.server_id
  try {
    const server = await adminApi.get<any>(`/admin/mcp-servers/${tk.server_id}`)
    form.transport = server.transport ?? ''
    form.url = server.url ?? ''
    form.env_vars = ((server.env_vars ?? []) as Partial<McpEnvVar>[]).map(normalizeMcpEnvVar)
  } catch (e) {
    mcpScanError.value = apiErrorMessage(e)
  }
  mcpScanForm.value = form
  mcpScanDialog.value?.showModal()
}

function closeMcpScanModal() { mcpScanDialog.value?.close() }

async function runMcpScan() {
  mcpScanError.value = ''
  const f = mcpScanForm.value
  if (!f.serverId) return

  mcpScanning.value = true
  try {
    const body = {
      env_vars: f.env_vars.filter(e => e.key.trim()),
    }
    const res = await adminApi.post<{ ok: boolean; toolkitId: string; serverId: string }>(`/admin/mcp-servers/${f.serverId}/scan`, body)
    toast.info(t('toolMarketExtra.manualScanStarted'))
    closeMcpScanModal()
    await loadToolkits()
    void watchMcpScan(res.toolkitId, res.serverId)
  } catch (e) {
    mcpScanError.value = apiErrorMessage(e)
  } finally {
    mcpScanning.value = false
  }
}

function toggleEnvDynamic(ev: McpEnvVar) {
  if (ev.dynamic) {
    ev.dynamic = ''
  } else {
    ev.dynamic = presetEnvVarKeys.value[0] ?? ''
    ev.value = ''
    ev.secret = false
  }
}

// ── MCP 弹层 ──────────────────────────────────────────────

async function openMcpModal(toolkitId: string | null) {
  mcpSaveError.value = ''
  if (toolkitId) {
    try {
      // 取 toolkit 名称 + 已关联的最新 server 配置（用于回填）
      const tk = toolkits.value.find(t => t.id === toolkitId)
      const form = emptyMcpForm()
      form.toolkitId = toolkitId
      form.name = tk?.name ?? ''
      // 尝试加载已关联的最新 server 配置回填：先查 support 列表（已按 reported_at 倒序），取第一条
      try {
        const support = await adminApi.get<any>(`/admin/agent-tools/${toolkitId}/support`)
        const latestServerId = support?.rows?.[0]?.server_id
        if (latestServerId) {
          const server = await adminApi.get<any>(`/admin/mcp-servers/${latestServerId}`)
          form.version     = server.version ?? ''
          form.description = server.description ?? ''
          form.transport   = server.transport ?? 'streamable-http'
          form.url         = server.url ?? ''
          form.env_vars    = ((server.env_vars ?? []) as Partial<McpEnvVar>[]).map(normalizeMcpEnvVar)
          form.extraAction = server.extraAction ?? server.extra_action ?? undefined
        }
      } catch { /* 没有关联 server 时忽略，用空表单 */ }
      mcpForm.value = form
    } catch {
      mcpForm.value = emptyMcpForm()
    }
  } else {
    mcpForm.value = emptyMcpForm()
  }
  mcpDialog.value?.showModal()
}

function closeMcpModal() { mcpDialog.value?.close() }

async function saveMcpServer() {
  mcpSaveError.value = ''
  const f = mcpForm.value
  if (!f.toolkitId && !f.name.trim()) { mcpSaveError.value = t('toolMarketExtra.nameRequired'); return }
  if (!f.transport)                   { mcpSaveError.value = t('toolMarketExtra.transportRequired'); return }
  if (!f.url.trim())                  { mcpSaveError.value = t('toolMarketExtra.urlRequired'); return }

  mcpSaving.value = true
  try {
    const body: Record<string, any> = {
      name:        f.name.trim(),
      version:     f.version.trim(),
      description: f.description.trim() || undefined,
      transport:   f.transport,
      url:         f.url.trim(),
      env_vars:    f.env_vars.filter(e => e.key.trim()),
      extraAction: f.extraAction,
    }
    if (f.toolkitId) {
      // 更新模式：传 toolkit_id，后端按连接信息去重 server
      const res = await adminApi.put<{ toolkitId: string; serverId: string; isNew: boolean }>(`/admin/mcp-servers/by-toolkit/${f.toolkitId}`, body)
      void watchMcpScan(res.toolkitId, res.serverId)
    } else {
      // 新建模式：传名称，后端自动创建 toolkit
      body.toolkit_name = f.name.trim()
      const res = await adminApi.post<{ toolkitId: string; serverId: string; isNew: boolean }>('/admin/mcp-servers', body)
      void watchMcpScan(res.toolkitId, res.serverId)
    }
    toast.info(t('toolMarketExtra.scanStarted'))
    closeMcpModal()
    await loadToolkits()
  } catch (e) {
    mcpSaveError.value = apiErrorMessage(e)
  } finally {
    mcpSaving.value = false
  }
}

async function watchMcpScan(toolkitId: string, serverId: string): Promise<void> {
  const maxAttempts = 12
  for (let i = 0; i < maxAttempts; i++) {
    await delay(1000)
    try {
      const scan = await adminApi.get<McpScanStatus | null>(`/admin/agent-tools/${toolkitId}/mcp-scan-status?server_id=${encodeURIComponent(serverId)}`)
      if (!scan || scan.status === 'running') continue
      if (scan.status === 'failed') {
        toast.error(t('toolMarketExtra.scanFailedToast', { message: scan.error_message || t('toolMarketExtra.scanFailedFallback') }), 8000)
      } else {
        toast.success(t('toolMarketExtra.scanSuccessToast'))
      }
      await loadToolkits()
      return
    } catch {
      // keep polling until attempts are exhausted
    }
  }
  await loadToolkits()
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => window.setTimeout(resolve, ms))
}

// ── 工具函数 ──────────────────────────────────────────────

function formatTime(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', { hour12: false })
}

// ── 初始化 ────────────────────────────────────────────────

onMounted(async () => {
  const presets = await adminApi.get<{ keys: string[] }>('/admin/configs/preset-env-vars')
  presetEnvVarKeys.value = presets.keys
  await Promise.all([loadFilters(), loadToolkits()])
})
</script>
