<template>
  <div class="p-6">
    <div class="flex items-center justify-between mb-5">
      <h1 class="text-xl font-bold">{{ t('users.title') }}</h1>
      <button @click="openCreate" class="btn btn-primary btn-sm">{{ t('users.addBtn') }}</button>
    </div>

    <!-- 搜索栏 -->
    <div class="flex items-center gap-2 mb-4 flex-wrap">
      <input
        v-model="keyword"
        type="text"
        class="input input-bordered input-sm w-56"
        :placeholder="t('users.searchPlaceholder')"
        @keyup.enter="search"
      />
      <span class="text-sm text-base-content/50 whitespace-nowrap">{{ t('users.companyFilter') }}</span>
      <div :class="isAdmin ? 'w-80 shrink-0' : 'w-40 shrink-0'">
        <CompanySelector
          v-model="filterCompanyId"
          :mode="isAdmin ? 'admin' : 'person'"
          :placeholder="t('component.selectCompanyDefault')"
        />
      </div>
      <span class="text-sm text-base-content/50 whitespace-nowrap">{{ t('users.kindFilter') }}</span>
      <select v-model="filterKind" class="select select-bordered select-sm w-28">
        <option value="">{{ t('users.filterAll') }}</option>
        <option value="agent">Agent</option>
        <option value="person">Person</option>
      </select>
      <span class="text-sm text-base-content/50 whitespace-nowrap">{{ t('users.runtimeFilter') }}</span>
      <select v-model="filterRuntime" class="select select-bordered select-sm w-32">
        <option value="">{{ t('users.filterAll') }}</option>
        <option v-for="option in runtimeFilterOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
      </select>
      <span class="text-sm text-base-content/50 whitespace-nowrap">{{ t('users.launchModeFilter') }}</span>
      <select v-model="filterLaunchMode" class="select select-bordered select-sm w-28">
        <option value="">{{ t('users.filterAll') }}</option>
        <option value="container">{{ t('users.launchModeContainer') }}</option>
        <option value="native">{{ t('users.launchModeNative') }}</option>
      </select>
      <span class="text-sm text-base-content/50 whitespace-nowrap">{{ t('users.membershipFilter') }}</span>
      <select v-model="filterMembership" class="select select-bordered select-sm w-28">
        <option value="">{{ t('users.filterAll') }}</option>
        <option value="regular">{{ t('users.regularMember') }}</option>
        <option value="temporary">{{ t('users.shortTermMember') }}</option>
      </select>
      <button class="btn btn-primary btn-sm ml-2" @click="search">{{ t('common.search') }}</button>
      <button class="btn btn-ghost btn-sm" @click="resetSearch">{{ t('common.reset') }}</button>
    </div>

    <!-- 批量操作工具栏 -->
    <div class="flex items-center gap-2 mb-3 px-3 py-2 bg-base-200 rounded-lg">
      <span class="text-sm text-base-content/70">{{ t('users.batchSelected', { count: selectedIds.size }) }}</span>
      <div class="flex-1"></div>
      <button class="btn btn-sm btn-primary gap-1" :disabled="batchOperating || selectedContainerIds.length === 0" @click="batchOp('start')">
        <Play :size="13" />{{ t('users.batchStart') }}
      </button>
      <button class="btn btn-sm btn-error btn-outline gap-1" :disabled="batchOperating || selectedContainerIds.length === 0" @click="batchOp('stop')">
        <Square :size="13" />{{ t('users.batchStop') }}
      </button>
      <button class="btn btn-sm btn-warning btn-outline gap-1" :disabled="batchOperating || selectedContainerIds.length === 0" @click="batchOp('restart')">
        <RotateCcw :size="13" />{{ t('users.batchRestart') }}
      </button>
      <div class="w-px h-5 bg-base-content/20 mx-1"></div>
      <button
        class="btn btn-sm btn-info btn-outline gap-1"
        :disabled="sendingRestart || selectedRuntimeAgentIds.length === 0"
        @click="batchSendRestart"
      >
        <Send :size="13" />{{ t('users.batchSendRestart') }}
      </button>
    </div>

    <!-- 列表 -->
    <div class="card bg-base-100 shadow">
      <div class="card-body p-0">
        <AdminTable max-height="calc(100vh - 300px)">
          <thead>
            <tr>
              <th class="admin-table-select w-8">
                <input
                  type="checkbox"
                  class="checkbox checkbox-sm"
                  :checked="selectableAgentsOnPage.length > 0 && selectableAgentsOnPage.every(u => selectedIds.has(u.id))"
                  :indeterminate="selectableAgentsOnPage.some(u => selectedIds.has(u.id)) && !selectableAgentsOnPage.every(u => selectedIds.has(u.id))"
                  @change="toggleSelectAll"
                />
              </th>
              <th class="admin-table-name">{{ t('users.colName') }}</th>
              <th>{{ t('users.colId') }}</th>
              <th>{{ t('users.colKind') }}</th>
              <th>{{ t('users.colAgentTemplate') }}</th>
              <th>{{ t('users.colVisibility') }}</th>
              <th>{{ t('users.colMembership') }}</th>
              <th>{{ t('users.colRuntime') }}</th>
              <th>{{ t('users.colModelName') }}</th>
              <th>{{ t('users.colRuntimeVersion') }}</th>
              <th>{{ t('users.colCompany') }}</th>
              <th>{{ t('users.colCreatedAt') }}</th>
              <th>{{ t('users.colWsConnection') }}</th>
              <th>{{ t('users.colContainer') }}</th>
              <th>{{ t('users.colToken') }}</th>
              <th class="admin-table-actions">{{ t('users.colActions') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="u in users" :key="u.id" class="hover">
              <td class="admin-table-select">
                <input
                  v-if="isSelectableAgent(u)"
                  type="checkbox"
                  class="checkbox checkbox-sm"
                  :checked="selectedIds.has(u.id)"
                  @change="toggleSelect(u.id)"
                />
              </td>
              <td class="admin-table-name">
                <div class="flex items-center gap-2">
                  <div class="avatar" :class="u.avatar ? '' : 'placeholder'">
                    <div class="w-7 rounded-full bg-neutral text-neutral-content text-xs">
                      <img v-if="u.avatar" :src="u.avatar" :alt="u.name" />
                      <span v-else>{{ u.name?.[0] ?? '?' }}</span>
                    </div>
                  </div>
                  {{ u.name }}
                </div>
              </td>
              <td class="font-mono text-xs">{{ u.id }}</td>
              <td>
                <span :class="['badge badge-sm', u.kind === 'agent' ? 'badge-primary' : u.kind === 'system' ? 'badge-warning' : 'badge-secondary']">
                  <Bot v-if="u.kind === 'agent'" :size="11" class="inline mr-0.5" />
                  <Bell v-else-if="u.kind === 'system'" :size="11" class="inline mr-0.5" />
                  <User v-else :size="11" class="inline mr-0.5" />
                  {{ u.kind }}
                </span>
              </td>
              <td>
                <span v-if="u.kind === 'agent' && u.template" class="badge badge-sm badge-outline">
                  {{ u.template.name }}
                </span>
                <span v-else class="text-base-content/30">—</span>
              </td>
              <td>
                <span v-if="u.kind === 'agent'" class="text-xs whitespace-nowrap">
                  {{ u.visibility_mode === 'company' ? t('userForm.visibilityModeCompany') : t('userForm.visibilityModeDefault') }}
                </span>
                <span v-else class="text-base-content/30">—</span>
              </td>
              <td>
                <span v-if="u.is_temporary" class="badge badge-sm badge-warning badge-outline">
                  {{ t('users.shortTermMember') }}
                </span>
                <span v-else class="badge badge-sm badge-ghost">
                  {{ t('users.regularMember') }}
                </span>
              </td>
              <td>
                <template v-if="u.kind === 'agent' && u.runtime">
                  <span class="badge badge-sm badge-outline font-mono text-xs">{{ u.runtime }}</span>
                </template>
                <span v-else class="text-base-content/30">—</span>
              </td>
              <td>
                <span v-if="u.kind === 'agent' && u.model_name" class="font-mono text-xs whitespace-nowrap">{{ u.model_name }}</span>
                <span v-else class="text-base-content/30">—</span>
              </td>
              <td>
                <template v-if="u.kind === 'agent'">
                  <span v-if="u.runtime_version" class="font-mono text-xs">{{ u.runtime_version }}</span>
                  <span v-else class="text-xs text-base-content/30">{{ t('users.notConnected') }}</span>
                </template>
                <span v-else class="text-base-content/30">{{ t('common.noData') }}</span>
              </td>
              <td class="text-xs">
                <span v-if="u.kind === 'agent' && u.company_id" class="badge badge-sm badge-outline">{{ companyNameMap.get(u.company_id) ?? u.company_id }}</span>
                <span v-else-if="u.kind === 'agent'" class="text-base-content/30 text-xs">{{ t('users.globalMember') }}</span>
                <span v-else class="text-base-content/30">{{ t('common.noData') }}</span>
              </td>
              <td class="text-xs text-base-content/50">{{ formatTime(u.created_at) }}</td>
              <td>
                <template v-if="u.kind === 'agent'">
                  <div v-if="wsConnectedMap.get(u.id) === true" class="flex items-center gap-1.5">
                    <span class="badge badge-success badge-sm gap-1">
                      <span class="inline-block w-1.5 h-1.5 rounded-full bg-success-content"></span>
                      {{ t('users.wsConnected') }}
                    </span>
                    <span v-if="workStatusMap.get(u.id) === 'busy'" class="badge badge-warning badge-sm gap-1">
                      {{ t('users.workBusy') }}
                    </span>
                  </div>
                  <span v-else class="badge badge-ghost badge-sm">{{ t('users.wsDisconnected') }}</span>
                </template>
                <span v-else class="text-base-content/30">—</span>
              </td>
              <td>
                <template v-if="isContainerManagedAgent(u)">
                  <!-- 容器状态由后端统一映射，Docker/K8s 共用这一套 badge 显示 -->
                  <span v-if="containerStatusMap.get(u.id)" :class="['badge badge-sm gap-1', containerStatusBadgeClass(containerStatusMap.get(u.id))]">
                    <span class="inline-block w-1.5 h-1.5 rounded-full bg-success-content"></span>
                    {{ containerStatusText(containerStatusMap.get(u.id)) }}
                  </span>
                  <span v-else class="text-base-content/30">—</span>
                </template>
                <span v-else class="text-base-content/30">—</span>
              </td>
              <td>
                <div v-if="u.api_token" class="flex items-center gap-1.5">
                  <span class="font-mono text-xs opacity-60 select-none whitespace-nowrap">{{ displayApiToken(u.api_token) }}</span>
                  <button
                    type="button"
                    class="btn btn-ghost btn-xs btn-square"
                    :title="copiedTokenUserId === u.id ? t('component.copied') : t('users.copyToken')"
                    :aria-label="copiedTokenUserId === u.id ? t('component.copied') : t('users.copyToken')"
                    @click="copyAgentToken(u)"
                  >
                    <Check v-if="copiedTokenUserId === u.id" :size="12" class="text-success" />
                    <Copy v-else :size="12" />
                  </button>
                </div>
                <span v-else class="text-base-content/30">—</span>
              </td>
              <td class="admin-table-actions">
                <div v-if="u.kind !== 'system'" class="flex items-center gap-1 whitespace-nowrap">
                  <button @click="openEdit(u)" class="btn btn-ghost btn-xs">{{ t('users.editBtn') }}</button>
                  <button v-if="!isAdmin && u.id !== auth.adminUser?.id && u.canChat !== false" @click="openChat(u.id)" class="btn btn-ghost btn-xs gap-1"><MessageSquare :size="12" /> {{ t('users.openChat') }}</button>
                  <button
                    v-if="isContainerManagedAgent(u) || u.kind === 'agent' || isAdmin"
                    class="btn btn-ghost btn-xs gap-1"
                    :aria-expanded="moreMenuUser?.id === u.id"
                    @click.stop="toggleMoreMenu(u, $event)"
                  ><Ellipsis :size="12" /> {{ t('users.moreActions') }}</button>
                </div>
                <span v-else class="text-xs text-base-content/30">{{ t('users.systemBuiltin') }}</span>
              </td>
            </tr>
          </tbody>
          <template #footer>
            <!-- 分页 -->
            <AdminPagination
              v-if="total > 0"
              :total="total"
              :page="page"
              :page-size="pageSize"
              @goto="goPage"
              @page-size-change="s => { pageSize = s; page = 1; loadUsers() }"
            />
          </template>
        </AdminTable>
      </div>
    </div>

    <!-- 更多操作菜单挂载到 body，避免被表格滚动容器裁剪。 -->
    <Teleport to="body">
      <ul
        v-if="moreMenuUser"
        ref="moreMenuRef"
        class="menu fixed z-[9999] w-36 rounded-box border border-base-300 bg-base-100 p-1 shadow-lg"
        :style="moreMenuStyle"
        @click.stop
      >
        <li v-if="isContainerManagedAgent(moreMenuUser)">
          <button @click="openContainerModal(moreMenuUser); closeMoreMenu()"><Box :size="12" /> {{ t('users.manageContainer') }}</button>
        </li>
        <li v-if="moreMenuUser.kind === 'agent'">
          <button @click="credentialUser = moreMenuUser; closeMoreMenu()"><KeyRound :size="12" /> {{ t('credentials.menu') }}</button>
        </li>
        <li v-if="moreMenuUser.kind === 'agent'">
          <button @click="openChannelModal(moreMenuUser); closeMoreMenu()"><Radio :size="12" /> {{ t('users.channelBtn') }}</button>
        </li>
        <li v-if="isAdmin">
          <button class="text-error" @click="deleteUser(moreMenuUser); closeMoreMenu()"><Trash2 :size="12" /> {{ t('users.deleteBtn') }}</button>
        </li>
      </ul>
    </Teleport>

    <AgentCredentialsModal v-if="credentialUser" :key="credentialUser.id" :user="credentialUser" @close="credentialUser = null" />

    <!-- 批量操作进度弹窗 -->
    <div v-if="showBatchProgress" class="modal modal-open">
      <div class="modal-box w-11/12 max-w-lg">
        <!-- 标题 -->
        <div class="flex items-center justify-between mb-4">
          <h3 class="font-bold text-base flex items-center gap-2">
            <RotateCcw v-if="batchOpType === 'restart'" :size="16" />
            <Play v-else-if="batchOpType === 'start'" :size="16" />
            <Square v-else :size="16" />
            {{ batchOpType === 'start' ? t('users.batchStart') : batchOpType === 'stop' ? t('users.batchStop') : t('users.batchRestart') }}
          </h3>
          <button v-if="!batchOperating" class="btn btn-ghost btn-sm btn-square" @click="closeBatchProgress"><X :size="14" /></button>
        </div>

        <!-- 整体进度 -->
        <div class="mb-4">
          <div class="flex items-center justify-between text-sm mb-1">
            <span class="text-base-content/70">{{ t('users.batchProgress') }}</span>
            <span class="font-mono text-xs">{{ batchDoneCount }} / {{ batchTotalCount }}</span>
          </div>
          <progress class="progress progress-primary w-full" :value="batchDoneCount" :max="batchTotalCount"></progress>
        </div>

        <!-- 结果列表 -->
        <div class="max-h-72 overflow-y-auto space-y-1.5">
          <div
            v-for="item in batchResults"
            :key="item.userId"
            class="flex items-start gap-2 px-3 py-2 rounded-lg text-sm"
            :class="item.state === 'pending' ? 'bg-base-200' : item.state === 'running' ? 'bg-info/10' : item.ok ? 'bg-success/10' : 'bg-error/10'"
          >
            <!-- 状态图标 -->
            <span class="shrink-0 mt-0.5">
              <span v-if="item.state === 'running'" class="loading loading-spinner loading-xs text-info"></span>
              <CheckCircle v-else-if="item.state === 'done' && item.ok" :size="15" class="text-success" />
              <XCircle v-else-if="item.state === 'done' && !item.ok" :size="15" class="text-error" />
              <span v-else class="inline-block w-3.5 h-3.5 rounded-full border-2 border-base-300"></span>
            </span>
            <!-- 名称 -->
            <span class="flex-1 font-medium truncate">{{ item.userName }}</span>
            <!-- 结果说明 -->
            <span v-if="item.state === 'done' && item.ok" class="text-success text-xs shrink-0">{{ t('users.batchItemOk') }}</span>
            <span v-else-if="item.state === 'done' && !item.ok" class="text-error text-xs shrink-0 max-w-[160px] text-right">
              {{ item.error_code && te('users.' + item.error_code) ? t('users.' + item.error_code) : (item.error ?? t('common.operationFailed')) }}
            </span>
          </div>
        </div>

        <!-- 汇总 -->
        <div v-if="!batchOperating" class="mt-4 flex items-center gap-3 text-sm">
          <span class="text-success">✓ {{ batchResults.filter(r => r.ok).length }} {{ t('users.batchSucceeded') }}</span>
          <span v-if="batchResults.filter(r => r.state === 'done' && !r.ok).length > 0" class="text-error">✗ {{ batchResults.filter(r => r.state === 'done' && !r.ok).length }} {{ t('users.batchFailed') }}</span>
        </div>

        <div class="modal-action">
          <button v-if="!batchOperating" class="btn btn-primary btn-sm" @click="closeBatchProgress">{{ t('common.close') }}</button>
        </div>
      </div>
    </div>

    <!-- 新增成员弹窗 -->
    <div :class="['modal', showCreate && 'modal-open']">
      <div class="modal-box">
        <h3 class="font-bold text-lg mb-4">{{ t('userForm.createTitle') }}</h3>
        <form novalidate autocomplete="off" @submit.prevent="handleCreate">
          <div class="form-control mb-3">
            <label class="label label-text">{{ t('userForm.accountId') }}</label>
            <input v-model="form.id" type="text" class="input input-bordered input-sm" :placeholder="t('userForm.accountIdPlaceholder')" autocomplete="off" />
          </div>
          <div class="form-control mb-3">
            <label class="label label-text">{{ t('userForm.displayName') }}</label>
            <input v-model="form.name" type="text" class="input input-bordered input-sm" autocomplete="off" />
          </div>
          <div v-if="isAdmin" class="form-control mb-3">
            <label class="label label-text">{{ t('userForm.kindLabel') }}</label>
            <select v-model="form.kind" class="select select-bordered select-sm">
              <option value="agent">{{ t('userForm.kindAgent') }}</option>
              <option value="person">{{ t('userForm.kindPerson') }}</option>
            </select>
          </div>
          <div v-else class="form-control mb-3">
            <label class="label label-text">{{ t('userForm.kindLabel') }}</label>
            <div class="input input-bordered input-sm flex items-center gap-1.5 opacity-60"><Bot :size="13" /> {{ t('userForm.kindAgent') }}</div>
          </div>
          <div v-if="form.kind === 'agent'" class="form-control mb-3">
            <label class="label label-text">{{ t('userForm.runtimeLabel') }} <span class="text-error ml-1">*</span></label>
            <select v-model="form.runtime" class="select select-bordered select-sm">
              <option value="" disabled>{{ t('userForm.runtimeNotSet') }}</option>
              <option v-for="option in createRuntimeOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
            </select>
            <span class="label-text-alt text-base-content/50 mt-1">{{ t('userForm.runtimeHint') }}</span>
          </div>
          <div v-if="form.kind === 'agent'" class="form-control mb-3">
            <label class="label label-text">{{ t('userForm.companyLabel') }} <span v-if="!isAdmin" class="text-error ml-1">*</span></label>
            <CompanySelector
              v-model="form.company_id"
              :mode="isAdmin ? 'admin' : 'person'"
              :required="false"
              :placeholder="t('userForm.companyPlaceholder')"
            />
            <span class="label-text-alt text-base-content/50 mt-1">{{ t('userForm.companyHint') }}</span>
          </div>
          <div v-if="form.kind === 'agent'" class="form-control mb-3">
            <label class="label label-text">{{ t('userForm.visibilityModeLabel') }}</label>
            <select v-model="form.visibility_mode" class="select select-bordered select-sm" :disabled="!form.company_id">
              <option value="default">{{ t('userForm.visibilityModeDefault') }}</option>
              <option value="company">{{ t('userForm.visibilityModeCompany') }}</option>
            </select>
            <span class="label-text-alt text-base-content/50 mt-1">
              {{ form.company_id ? t('userForm.visibilityModeHint') : t('userForm.visibilityModeNoCompanyHint') }}
            </span>
          </div>
          <div v-if="form.kind === 'person'" class="form-control mb-3">
            <label class="label label-text">{{ t('userForm.passwordLabel') }}</label>
            <input v-model="form.password" type="password" class="input input-bordered input-sm" :placeholder="t('userForm.passwordPlaceholder')" autocomplete="new-password" />
          </div>
          <div v-if="createError" class="alert alert-error py-2 text-sm mb-3">{{ createError }}</div>
          <div class="modal-action">
            <button type="button" @click="showCreate = false" class="btn btn-ghost btn-sm">{{ t('common.cancel') }}</button>
            <button class="btn btn-primary btn-sm" :disabled="creating">{{ t('common.create') }}</button>
          </div>
        </form>
      </div>
      <div class="modal-backdrop" @click="showCreate = false"></div>
    </div>

    <!-- Paseo 配对弹层 -->
    <div v-if="showPairing" class="modal modal-open">
      <div class="modal-box w-11/12 max-w-lg">
        <!-- 标题 -->
        <div class="flex items-center justify-between mb-4">
          <h3 class="font-bold text-base flex items-center gap-2">
            <QrCode :size="16" />
            {{ t('pairing.modalTitle') }}
            <span class="text-sm font-normal text-base-content/50">· {{ pairingUser?.name }}</span>
          </h3>
          <button class="btn btn-ghost btn-sm btn-square" @click="showPairing = false"><X :size="14" /></button>
        </div>

        <!-- 加载中 -->
        <div v-if="pairingLoading" class="py-10 flex justify-center">
          <span class="loading loading-spinner loading-md"></span>
        </div>

        <!-- 加载出错 -->
        <div v-else-if="pairingError" class="alert alert-error py-2 text-sm mb-4">{{ pairingError }}</div>

        <!-- 有 offer -->
        <template v-else-if="pairingOffer">
          <p class="text-sm text-base-content/60 mb-5">{{ t('pairing.desc') }}</p>

          <!-- 配对链接 -->
          <div class="mb-5">
            <div class="text-xs font-semibold text-base-content/50 uppercase tracking-wide mb-2">{{ t('pairing.urlLabel') }}</div>
            <a
              :href="pairingOffer.url"
              target="_blank"
              class="block font-mono text-xs bg-base-200 rounded px-3 py-2 break-all text-primary hover:underline mb-2"
            >{{ pairingOffer.url }}</a>
            <div class="flex gap-2">
              <a :href="pairingOffer.url" target="_blank" class="btn btn-sm btn-primary gap-1">
                <ExternalLink :size="13" />{{ t('pairing.openBtn') }}
              </a>
              <button class="btn btn-sm btn-outline gap-1" @click="copyPairingUrl">
                <Copy :size="13" />{{ pairingCopied ? t('pairing.copied') : t('pairing.copyBtn') }}
              </button>
            </div>
          </div>

          <!-- 二维码 -->
          <div v-if="pairingOffer.qr" class="mb-4">
            <div class="text-xs font-semibold text-base-content/50 uppercase tracking-wide mb-2">{{ t('pairing.qrLabel') }}</div>
            <div class="bg-base-200 rounded p-3 overflow-x-auto">
              <pre class="text-[7px] leading-[1.1] font-mono select-none whitespace-pre">{{ pairingOffer.qr }}</pre>
            </div>
            <p class="text-xs text-base-content/40 mt-2">{{ t('pairing.qrDesc') }}</p>
          </div>

          <!-- 更新时间 -->
          <p class="text-xs text-base-content/30 text-right mt-2">
            {{ t('pairing.updatedAt', { time: formatTime(pairingOffer.updated_at) }) }}
          </p>
        </template>

        <!-- 无 offer（404，agent 尚未上报） -->
        <div v-else class="py-8 text-center text-base-content/40 text-sm">
          {{ t('pairing.noOffer') }}
        </div>

        <div class="modal-action mt-4">
          <button class="btn btn-ghost btn-sm" @click="showPairing = false">{{ t('common.close') }}</button>
        </div>
      </div>
      <div class="modal-backdrop" @click="showPairing = false"></div>
    </div>

    <!-- 容器管理弹层 -->
    <div v-if="showContainer" class="modal modal-open">
      <div class="modal-box flex flex-col p-0 overflow-hidden" style="width:90vw;max-width:90vw;height:90vh;max-height:90vh;">

        <!-- 头部 -->
        <div class="flex items-center justify-between px-6 py-4 border-b border-base-300 shrink-0">
          <div>
            <h3 class="font-bold text-base flex items-center gap-2">
              <Box :size="16" />
              {{ t('userForm.containerModalTitle') }}
              <span class="text-sm font-normal text-base-content/50">· {{ containerUser?.name }}</span>
            </h3>
          </div>
          <button class="btn btn-ghost btn-sm btn-square" @click="closeContainerModal()"><X :size="14" /></button>
        </div>

        <!-- 内容区 -->
        <div class="flex-1 flex flex-col min-h-0 px-6 py-4 gap-4">

          <!-- 状态行 -->
          <div class="flex items-center gap-3">
            <span class="text-sm font-medium text-base-content/70">{{ t('userForm.containerStatusLabel') }}：</span>
            <span v-if="containerStatusLoading" class="loading loading-spinner loading-xs"></span>
            <template v-else>
              <!-- 弹窗状态 badge 复用列表映射，保证新增 K8s 状态显示一致 -->
              <span v-if="containerStatus" :class="['badge badge-sm gap-1', containerStatusBadgeClass(containerStatus)]">
                <span class="inline-block w-1.5 h-1.5 rounded-full bg-success-content"></span>
                {{ containerStatusText(containerStatus) }}
              </span>
              <span v-else class="badge badge-ghost badge-sm">—</span>
            </template>
            <button type="button" class="btn btn-ghost btn-xs" @click="() => refreshContainerStatus()" :disabled="containerStatusLoading">
              <RefreshCw :size="12" />{{ t('userForm.containerRefreshBtn') }}
            </button>
          </div>

          <!-- 操作按钮 -->
          <div class="flex gap-2">
            <button
              type="button"
              class="btn btn-primary btn-sm"
              :class="{ loading: containerStarting }"
              :disabled="containerStarting || containerStopping || containerCleaning || containerStatus === 'running' || containerStatus === 'pending' || containerStatus === 'stopping'"
              @click="startContainer"
            >{{ containerStarting ? t('userForm.containerStarting') : t('userForm.containerStartBtn') }}</button>
            <button
              type="button"
              class="btn btn-error btn-sm"
              :class="{ loading: containerStopping }"
              :disabled="containerStarting || containerStopping || containerCleaning || containerStatus !== 'running'"
              @click="stopContainer"
            >{{ containerStopping ? t('userForm.containerStopping') : t('userForm.containerForceStopBtn') }}</button>
            <button
              type="button"
              class="btn btn-warning btn-outline btn-sm"
              :class="{ loading: containerCleaning }"
              :disabled="containerStarting || containerStopping || containerCleaning || containerStatus === 'pending' || containerStatus === 'stopping'"
              @click="deleteContainerResources"
            >{{ containerCleaning ? t('userForm.containerCleaning') : t('userForm.containerCleanupBtn') }}</button>
          </div>

          <!-- 错误提示 -->
          <div v-if="containerOpError" class="alert alert-error py-2 text-sm">{{ containerOpError }}</div>

          <!-- K8s 运行时详情：Docker 返回这些字段为空时不会展示 -->
          <div v-if="containerDetails && (containerDetails.podName || containerDetails.deploymentName || containerDetails.reason || containerDetails.image)" class="grid grid-cols-2 lg:grid-cols-4 gap-2 text-xs bg-base-200 rounded-lg px-3 py-2">
            <div v-if="containerDetails.deploymentName">
              <span class="text-base-content/50">Deployment</span>
              <div class="font-mono truncate">{{ containerDetails.deploymentName }}</div>
            </div>
            <div v-if="containerDetails.podName">
              <span class="text-base-content/50">Pod</span>
              <div class="font-mono truncate">{{ containerDetails.podName }}</div>
            </div>
            <div v-if="containerDetails.image">
              <span class="text-base-content/50">Image</span>
              <div class="font-mono truncate">{{ containerDetails.image }}</div>
            </div>
            <div v-if="containerDetails.restartCount !== null">
              <span class="text-base-content/50">{{ t('userForm.containerRestartCount') }}</span>
              <div class="font-mono">{{ containerDetails.restartCount }}</div>
            </div>
            <div v-if="containerDetails.ready !== null">
              <span class="text-base-content/50">Ready</span>
              <div class="font-mono">{{ containerDetails.ready ? 'True' : 'False' }}</div>
            </div>
            <div v-if="containerDetails.reason">
              <span class="text-base-content/50">Reason</span>
              <div class="font-mono truncate">{{ containerDetails.reason }}</div>
            </div>
            <div v-if="containerDetails.message" class="col-span-2 lg:col-span-4">
              <span class="text-base-content/50">Message</span>
              <div class="font-mono break-words">{{ containerDetails.message }}</div>
            </div>
          </div>

          <!-- 警告提示（非致命，如未配置工作区挂载） -->
          <div
            v-for="w in containerWarnings"
            :key="w"
            class="alert alert-warning py-2 text-sm flex items-start gap-2"
          >
            <TriangleAlert :size="14" class="shrink-0 mt-0.5" />
            <span v-if="w === 'WORKSPACE_NOT_CONFIGURED'">{{ t('userForm.containerWorkspaceNotConfigured') }}</span>
            <span v-else>{{ w }}</span>
          </div>

          <!-- 日志区 -->
          <div class="border border-base-300 rounded-lg overflow-hidden flex flex-col flex-1 min-h-0">
            <!-- 日志工具栏 -->
            <div class="flex items-center gap-2 px-3 py-2 bg-base-200 border-b border-base-300 shrink-0">
              <span class="text-xs font-semibold text-base-content/60">{{ t('userForm.containerLogsTitle') }}</span>
              <span class="text-xs text-success ml-1 flex items-center gap-1">
                <span class="inline-block w-1.5 h-1.5 rounded-full bg-success animate-pulse"></span>
                {{ t('userForm.containerLogsRealtime') }}
              </span>
              <div class="flex-1"></div>
              <button type="button" class="btn btn-ghost btn-xs gap-1" @click="exportContainerLogs" :disabled="containerStatus === 'not_found' || containerStatus === 'stopping' || containerStatus === null || containerLogsExporting">
                <span v-if="containerLogsExporting" class="loading loading-spinner loading-xs"></span>
                <Download v-else :size="12" />{{ t('userForm.containerLogsExport') }}
              </button>
            </div>
            <!-- 日志内容 -->
            <div class="flex-1 min-h-0 overflow-hidden bg-base-100">
              <div v-if="containerLogsLoading && containerLogs.length === 0" class="flex justify-center py-8 text-neutral-content/40">
                <span class="loading loading-spinner loading-sm"></span>
              </div>
              <div v-else-if="containerLogs.length === 0" class="text-neutral-content/40 py-4 text-center">
                {{ t('userForm.containerLogsEmpty') }}
              </div>
              <LogEditor v-else ref="containerLogsEditorRef" :lines="containerLogs" />
            </div>
          </div>

        </div>

        <!-- 底部 -->
        <div class="shrink-0 flex justify-end px-6 py-3 border-t border-base-300 bg-base-100">
          <button type="button" class="btn btn-ghost btn-sm" @click="closeContainerModal()">{{ t('common.close') }}</button>
        </div>

      </div>
      <div class="modal-backdrop" @click="closeContainerModal()"></div>
    </div>

    <!-- 编辑成员弹窗 -->
    <div v-if="showEdit" class="modal modal-open">
      <div class="modal-box w-11/12 max-w-4xl h-[82vh] flex flex-col p-0 overflow-hidden">

        <!-- 头部 -->
        <div class="flex items-center justify-between px-6 py-4 border-b border-base-300 shrink-0">
          <div>
            <h3 class="font-bold text-base">{{ t('userForm.editTitle', { id: editForm.id }) }}</h3>
            <p class="text-xs text-base-content/40 mt-0.5">{{ t('userForm.editSubtitle') }}</p>
          </div>
          <button class="btn btn-ghost btn-sm btn-square" @click="showEdit = false"><X :size="14" /></button>
        </div>

        <!-- Tab 栏 -->
        <div class="px-6 pt-3 shrink-0 border-b border-base-300">
          <div role="tablist" class="tabs tabs-bordered">
            <button role="tab" class="tab" :class="{ 'tab-active': editTab === 'basic' }"   @click="editTab = 'basic'"><User :size="13" class="mr-1" /> {{ t('userForm.tabBasic') }}</button>
            <button v-if="editForm.kind === 'agent'" role="tab" class="tab" :class="{ 'tab-active': editTab === 'persona' }" @click="editTab = 'persona'; $nextTick(() => markdownPersonaRef?.refresh())"><Bot :size="13" class="mr-1" /> {{ t('userForm.tabPersona') }}</button>
            <button v-if="editForm.kind === 'agent'" role="tab" class="tab" :class="{ 'tab-active': editTab === 'toolkits' }" @click="editTab = 'toolkits'"><Wrench :size="13" class="mr-1" /> {{ t('userForm.tabToolkits') }}</button>
            <button v-if="editForm.kind === 'agent'" role="tab" class="tab" :class="{ 'tab-active': editTab === 'memory' }" @click="editTab = 'memory'; $nextTick(() => markdownMemoryRef?.refresh())"><Brain :size="13" class="mr-1" /> {{ t('userForm.tabMemory') }}</button>
            <button v-if="editForm.kind === 'agent'" role="tab" class="tab" :class="{ 'tab-active': editTab === 'rules' }" @click="editTab = 'rules'; $nextTick(() => markdownRulesRef?.refresh())"><ScrollText :size="13" class="mr-1" /> {{ t('userForm.tabRules') }}</button>
            <button v-if="isEditContainerManagedAgent()" role="tab" class="tab" :class="{ 'tab-active': editTab === 'imageParams' }" @click="editTab = 'imageParams'"><Container :size="13" class="mr-1" /> {{ t('userForm.tabImageParams') }}</button>
          </div>
        </div>

        <!-- 内容区 -->
        <form class="flex-1 overflow-hidden flex flex-col" novalidate autocomplete="off" @submit.prevent="handleEdit">
          <div class="flex-1 overflow-y-auto px-6 py-4">

            <!-- 基本信息 tab -->
            <div v-show="editTab === 'basic'" class="space-y-4">
              <div class="form-control">
                <label class="label label-text">{{ t('userForm.accountId') }}</label>
                <input :value="editForm.id" type="text" class="input input-bordered input-sm opacity-50" disabled />
              </div>
              <div class="form-control">
                <label class="label label-text">{{ t('userForm.displayName') }}</label>
                <input v-model="editForm.name" type="text" class="input input-bordered input-sm" autocomplete="off" />
              </div>
              <!-- 运行时信息（仅 agent，只读） -->
              <div v-if="editForm.kind === 'agent'" class="form-control">
                <label class="label label-text">{{ t('userForm.runtimeLabel') }}</label>
                <div class="flex items-center gap-2 input input-bordered input-sm opacity-60 cursor-not-allowed">
                  <span class="badge badge-outline badge-sm">{{ editForm.runtime ?? t('userForm.runtimeNotSet') }}</span>
                  <span v-if="editForm.runtime_version" class="text-xs text-base-content/50">{{ t('userForm.runtimeVersion', { v: editForm.runtime_version }) }}</span>
                  <span v-else class="text-xs text-base-content/30">{{ t('userForm.runtimeVersionPending') }}</span>
                </div>
                <span class="label-text-alt text-base-content/40 mt-1">{{ t('userForm.runtimeReadonly') }}</span>
              </div>
              <!-- 所属公司（仅 agent） -->
              <div v-if="editForm.kind === 'agent'" class="form-control">
                <label class="label label-text">{{ t('userForm.companyLabel') }}</label>
                <input
                  :value="editForm.company_id ? (companyNameMap.get(editForm.company_id) ?? editForm.company_id) : t('component.noCompany')"
                  type="text"
                  class="input input-bordered input-sm opacity-60"
                  disabled
                />
                <span class="label-text-alt text-base-content/40 mt-1">{{ t('userForm.companyEditHint') }}</span>
              </div>
              <!-- 成员可见性（仅 agent） -->
              <div v-if="editForm.kind === 'agent'" class="form-control">
                <label class="label label-text">{{ t('userForm.visibilityModeLabel') }}</label>
                <select v-model="editForm.visibility_mode" class="select select-bordered select-sm" :disabled="!editForm.company_id">
                  <option value="default">{{ t('userForm.visibilityModeDefault') }}</option>
                  <option value="company">{{ t('userForm.visibilityModeCompany') }}</option>
                </select>
                <span class="label-text-alt text-base-content/40 mt-1">
                  {{ editForm.company_id ? t('userForm.visibilityModeHint') : t('userForm.visibilityModeNoCompanyHint') }}
                </span>
              </div>
              <!-- 语言偏好（仅 agent） -->
              <div v-if="editForm.kind === 'agent'" class="form-control">
                <label class="label label-text">{{ t('userForm.langPrefLabel') }}</label>
                <select v-model="editForm.lang" class="select select-bordered select-sm">
                  <option v-for="opt in AGENT_LANG_OPTIONS" :key="opt.value" :value="opt.value">{{ t(opt.labelKey) }}</option>
                </select>
                <span class="label-text-alt text-base-content/40 mt-1">{{ t('userForm.langPrefHint') }}</span>
              </div>
              <div v-if="editForm.kind === 'person'" class="form-control">
                <label class="label label-text">{{ t('userForm.newPasswordLabel') }} <span class="text-base-content/40 text-xs ml-1">{{ t('userForm.newPasswordHint') }}</span></label>
                <input v-model="editForm.password" type="password" class="input input-bordered input-sm" :placeholder="t('userForm.newPasswordPlaceholder')" autocomplete="new-password" />
              </div>

              <!-- 头像 -->
              <div class="form-control">
                <label class="label label-text">{{ t('userForm.avatarLabel') }}</label>
                <div class="flex items-center gap-3">
                  <div class="avatar" :class="avatarPreview ? '' : 'placeholder'">
                    <div class="w-14 rounded-full bg-neutral text-neutral-content">
                      <img v-if="avatarPreview" :src="avatarPreview" :alt="editForm.name" />
                      <span v-else class="text-lg">{{ editForm.name?.[0] ?? '?' }}</span>
                    </div>
                  </div>
                  <div class="flex-1 flex flex-col gap-2">
                    <label class="btn btn-sm btn-outline w-full cursor-pointer">
                      <Upload v-if="!avatarUploading" :size="13" /> {{ avatarUploading ? t('userForm.uploading') : t('userForm.uploadAvatar') }}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/gif,image/webp"
                        class="hidden"
                        :disabled="avatarUploading"
                        @change="handleAvatarUpload"
                      />
                    </label>
                    <button
                      v-if="avatarPreview"
                      type="button"
                      class="btn btn-sm btn-ghost text-error w-full"
                      @click="clearAvatar"
                    >{{ t('userForm.clearAvatar') }}</button>
                  </div>
                </div>
                <p class="text-xs text-base-content/40 mt-1">{{ t('userForm.avatarHint') }}</p>
                <div v-if="avatarError" class="alert alert-error py-1 text-xs mt-1">{{ avatarError }}</div>
              </div>

              <!-- 绑定模版（仅 agent） -->
              <div v-if="editForm.kind === 'agent'" class="form-control">
                <label class="label label-text"><Package :size="13" class="mr-1" /> {{ t('userForm.bindTemplate') }}</label>
                <select v-model="editForm.template_id" class="select select-bordered select-sm">
                  <option :value="null">{{ t('userForm.noTemplate') }}</option>
                  <option v-for="tpl in agentTemplates" :key="tpl.id" :value="tpl.id">{{ tpl.name }}</option>
                </select>
                <!-- 模版预览 -->
                <template v-if="editForm.template_id">
                  <div
                    v-for="tpl in agentTemplates.filter(t => t.id === editForm.template_id)"
                    :key="tpl.id"
                    class="mt-2 p-3 rounded-lg border border-base-300 bg-base-200 space-y-1.5"
                  >
                    <p v-if="tpl.description" class="text-xs text-base-content/60">{{ tpl.description }}</p>
                    <div class="flex items-center gap-2">
                      <span class="text-xs text-base-content/50 w-10 shrink-0">{{ t('userForm.templatePersonaLabel') }}</span>
                      <span v-if="tpl.persona" class="text-xs line-clamp-1">{{ tpl.persona.slice(0, 60) }}{{ tpl.persona.length > 60 ? '…' : '' }}</span>
                      <span v-else class="text-xs text-base-content/30 italic">{{ t('userForm.templateSystemDefault') }}</span>
                    </div>
                    <div class="flex items-center gap-2">
                      <span class="text-xs text-base-content/50 w-10 shrink-0">{{ t('userForm.templateToolLabel') }}</span>
                      <span v-if="tpl.toolkits && tpl.toolkits.length > 0" class="text-xs">{{ t('userForm.templateToolCount', { count: tpl.toolkits.length }) }}</span>
                      <span v-else class="text-xs text-base-content/30 italic">{{ t('userForm.templateNotConfigured') }}</span>
                    </div>
                    <div class="flex items-center gap-2">
                      <span class="text-xs text-base-content/50 w-10 shrink-0">Skill</span>
                      <span v-if="tpl.skills && tpl.skills.length > 0" class="text-xs">{{ t('userForm.templateSkillCount', { count: tpl.skills.length }) }}</span>
                      <span v-else class="text-xs text-base-content/30 italic">{{ t('userForm.templateNotConfigured') }}</span>
                    </div>
                  </div>
                </template>
                <p v-if="agentTemplates.length === 0" class="text-xs text-base-content/40 mt-1">{{ t('userForm.noTemplateTip') }}</p>
              </div>

              <div v-if="editError" class="alert alert-error py-2 text-sm">{{ editError }}</div>
            </div>

            <!-- 人设 tab -->
            <div v-show="editTab === 'persona' && editForm.kind === 'agent'" class="flex flex-col h-full">
              <p class="text-xs text-base-content/40 mb-2">
                <template v-if="editForm.template_id && agentTemplates.find(t => t.id === editForm.template_id)?.persona">
                  {{ t('userForm.personaHintTemplate', { name: agentTemplates.find(tpl => tpl.id === editForm.template_id)?.name ?? '' }) }}
                </template>
                <template v-else>{{ t('userForm.personaHintDefault') }}</template>
              </p>
              <MarkdownEditor
                ref="markdownPersonaRef"
                v-model="editPersonaVal"
                :height="440"
                :placeholder="t('userForm.personaPlaceholder')"
              />
            </div>

            <!-- 工具配置 tab -->
            <div v-show="editTab === 'toolkits' && editForm.kind === 'agent'" class="space-y-4">
              <div v-if="!editForm.template_id" class="text-center py-8 text-base-content/40">
                <p>{{ t('userForm.noToolkitNeeded') }}</p>
                <p class="text-xs mt-1">{{ t('userForm.noToolkitNeededHint') }}</p>
              </div>
              <div v-else-if="toolkitLoading" class="flex justify-center py-8">
                <span class="loading loading-spinner loading-md"></span>
              </div>
              <div v-else-if="showToolkitRuntimeVersionHint" class="text-center py-8 text-base-content/40">
                <p>{{ t('userForm.toolkitParamsUnavailablePendingRuntime') }}</p>
                <p class="text-xs mt-1">{{ t('userForm.toolkitParamsUnavailablePendingRuntimeHint') }}</p>
              </div>
              <div v-else-if="toolkitConfigs.length === 0" class="text-center py-8 text-base-content/40">
                <p>{{ t('userForm.noToolkitParams') }}</p>
              </div>
              <div v-else class="space-y-6">
                <ToolkitParamsForm
                  :toolkits="toolkitConfigs"
                  show-source
                  show-origin
                  show-extra-actions
                  :action-loading-key="toolkitActionLoadingKey"
                  @extra-action="executeToolkitExtraAction"
                />
              </div>
              <div v-if="toolkitConfigError" class="alert alert-error py-2 text-sm">{{ toolkitConfigError }}</div>
            </div>

            <!-- 初始记忆 tab -->
            <div v-show="editTab === 'memory' && editForm.kind === 'agent'" class="flex flex-col h-full">
              <p class="text-xs text-base-content/40 mb-2">
                {{ t('userForm.memoryHint') }}
              </p>
              <MarkdownEditor
                ref="markdownMemoryRef"
                v-model="editMemoryVal"
                :height="440"
                :placeholder="t('userForm.memoryPlaceholder')"
              />
            </div>

            <!-- 工作守则 tab -->
            <div v-show="editTab === 'rules' && editForm.kind === 'agent'" class="space-y-4">
              <div>
                <div class="text-xs font-medium text-base-content/70 mb-2">系统配置的工作守则</div>
                <div class="min-h-16 max-h-40 overflow-y-auto rounded border border-base-300 bg-base-200/60 p-3 text-sm text-base-content/80">
                  <MarkdownBody v-if="rulesDefault.trim()" :content="rulesDefault" />
                  <div v-else class="text-base-content/40">未配置系统工作守则</div>
                </div>
              </div>

              <div>
                <div class="text-xs font-medium text-base-content/70 mb-2">所属部门的工作守则</div>
                <div v-if="editDeptRulesLoading" class="rounded border border-base-300 bg-base-200/60 p-3 text-sm text-base-content/40">
                  <span class="loading loading-spinner loading-xs mr-2"></span>加载中...
                </div>
                <div v-else-if="editDeptRulesError" class="alert alert-error py-2 text-sm">{{ editDeptRulesError }}</div>
                <div v-else-if="editDeptRuleItems.length === 0" class="rounded border border-base-300 bg-base-200/60 p-3 text-sm text-base-content/40">
                  未配置部门工作守则
                </div>
                <div v-else class="space-y-2">
                  <div
                    v-for="item in editDeptRuleItems"
                    :key="item.id"
                    class="max-h-36 overflow-y-auto rounded border border-base-300 bg-base-200/60 p-3"
                  >
                    <div class="text-xs font-medium text-base-content/60 mb-2">{{ item.name }}</div>
                    <MarkdownBody :content="item.rules" />
                  </div>
                </div>
              </div>

              <div>
                <p class="text-xs text-base-content/40 mb-2">
                  成员级工作守则会追加到系统和部门守则之后。
                </p>
                <MarkdownEditor
                  ref="markdownRulesRef"
                  v-model="editRulesVal"
                  :height="260"
                  :placeholder="t('userForm.rulesPlaceholder')"
                />
              </div>
            </div>

            <!-- 镜像参数 tab（agno / paseo runtime） -->
            <div v-show="editTab === 'imageParams' && isEditContainerManagedAgent()">
              <p class="text-xs text-base-content/40 mb-4">{{ t('userForm.imageParamsHint') }}</p>

              <div v-if="imageParamsLoading" class="flex justify-center py-8">
                <span class="loading loading-spinner loading-md"></span>
              </div>

              <div v-else-if="globalEnvVars.filter(v => !v.dynamic).length === 0" class="text-center py-8 text-base-content/40 text-sm border border-dashed border-base-300 rounded-lg">
                {{ t('userForm.imageParamsEmpty') }}
              </div>

              <div v-else class="space-y-3">
                <div
                  v-for="envVar in globalEnvVars.filter(v => !v.dynamic)"
                  :key="envVar.key"
                  class="flex items-start gap-3"
                >
                  <label class="shrink-0 w-48 text-xs font-mono font-medium text-base-content/80 text-right mt-2">{{ envVar.key }}</label>
                  <div class="flex-1 flex flex-col gap-1">
                    <input
                      v-model="envOverrideValues[envVar.key]"
                      :type="envVar.secret ? 'password' : 'text'"
                      class="input input-bordered input-sm font-mono w-full"
                      :placeholder="imageParamPlaceholder(envVar)"
                      :autocomplete="envVar.secret ? 'new-password' : 'off'"
                    />
                    <p v-if="envVar.description" class="text-xs text-base-content/40 leading-tight">{{ envVar.description }}</p>
                  </div>
                </div>
              </div>
            </div>

            </div>

          <!-- 底部操作 -->
          <div class="shrink-0 flex items-center justify-between px-6 py-3 border-t border-base-300 bg-base-100">
            <div class="flex items-center gap-2">
              <button
                v-if="editTab === 'persona' && editForm.kind === 'agent'"
                type="button"
                class="btn btn-xs btn-ghost text-warning"
                @click="resetPersonaToDefault"
              >↩ {{ editForm.template_id && agentTemplates.find(tpl => tpl.id === editForm.template_id)?.persona ? t('userForm.restoreTemplateDefault') : t('userForm.restoreSystemDefault') }}</button>
              <button
                v-if="editTab === 'memory' && editForm.kind === 'agent' && editMemoryVal.trim()"
                type="button"
                class="btn btn-xs btn-ghost text-error"
                @click="editMemoryVal = ''; markdownMemoryRef?.forceSet('')"
              >{{ t('userForm.clearMemory') }}</button>
              <span v-if="editSavedTip" class="text-sm text-success"><Check :size="13" class="text-success" /> {{ t('userForm.savedTip') }}</span>
            </div>
            <div class="flex gap-2">
              <button type="button" class="btn btn-ghost btn-sm" @click="showEdit = false">{{ t('common.cancel') }}</button>
              <button
                type="submit"
                class="btn btn-primary btn-sm"
                :class="{ loading: editing || avatarUploading }"
                :disabled="editing || avatarUploading"
              >{{ t('common.save') }}</button>
            </div>
          </div>
        </form>

      </div>
      <div class="modal-backdrop" @click="showEdit = false"></div>
    </div>
  </div>

  <!-- 全局 tooltip（Teleport 到 body 脱离弹层 DOM） -->
  <Teleport to="body">
    <div
      v-if="tooltipVisible"
      ref="tooltipEl"
      class="fixed z-[9999]"
      :style="{ left: tooltipX + 'px', top: tooltipY + 'px' }"
      @mouseenter="clearTooltipTimer"
      @mouseleave="scheduleHideTooltip"
    >
      <div
        class="bg-neutral text-neutral-content text-xs rounded px-3 py-2 shadow text-left pointer-events-none"
        style="min-width: 240px; max-width: 480px; white-space: normal;"
      >
        {{ tooltipText }}
      </div>
      <div
        class="absolute top-full left-1/2 -translate-x-1/2 border-4 border-transparent border-t-neutral"
      ></div>
    </div>
  </Teleport>

  <!-- 消息渠道配置弹层 -->
  <div v-if="showChannel" class="modal modal-open">
    <div class="modal-box w-11/12 max-w-lg">
      <!-- 标题 -->
      <div class="flex items-center justify-between mb-5">
        <h3 class="font-bold text-base flex items-center gap-2">
          <Radio :size="16" />
          {{ t('userForm.channelModalTitle', { name: channelUser?.name ?? '' }) }}
        </h3>
        <button class="btn btn-ghost btn-sm btn-square" @click="closeChannelModal"><X :size="14" /></button>
      </div>

      <!-- 加载中 -->
      <div v-if="channelLoading" class="py-8 flex justify-center">
        <span class="loading loading-spinner loading-md"></span>
      </div>

      <template v-else>
        <!-- 飞书渠道 -->
        <div class="border border-base-300 rounded-lg p-4">
          <div class="flex items-center justify-between mb-4">
            <h4 class="font-semibold text-sm flex items-center gap-2">
              <span class="i-feishu w-4 h-4"></span>{{ t('userForm.channelFeishu') }}
            </h4>
            <span v-if="feishuBotIdentityVerified" class="badge badge-success badge-sm">{{ t('userForm.channelBound') }}</span>
            <span v-else-if="feishuBound" class="badge badge-warning badge-sm">{{ t('userForm.channelIdentityPending') }}</span>
            <span v-else class="badge badge-ghost badge-sm">{{ t('userForm.channelUnbound') }}</span>
          </div>

          <div role="tablist" class="tabs tabs-boxed mb-4">
            <button
              type="button"
              role="tab"
              class="tab text-xs"
              :class="{ 'tab-active': channelMode === 'auto' }"
              :disabled="channelUser?.is_temporary"
              @click="selectChannelMode('auto')"
            >{{ t('userForm.channelAutoTab') }}</button>
            <button
              type="button"
              role="tab"
              class="tab text-xs"
              :class="{ 'tab-active': channelMode === 'manual' }"
              @click="selectChannelMode('manual')"
            >{{ t('userForm.channelManualTab') }}</button>
          </div>

          <!-- 扫码自动创建 -->
          <div v-if="channelMode === 'auto'" class="space-y-4">
            <p class="text-xs leading-5 text-base-content/70">
              {{ t('userForm.channelAutoDesc') }}
            </p>

            <ul class="steps steps-vertical w-full text-xs sm:steps-horizontal">
              <li class="step" :class="{ 'step-primary': feishuBound }">
                {{ t('userForm.channelSetupStepCreate') }}
              </li>
              <li class="step" :class="{ 'step-primary': feishuBotIdentityVerified }">
                {{ t('userForm.channelSetupStepIdentity') }}
              </li>
              <li class="step" :class="{ 'step-primary': managementPermissionSubmitted }">
                {{ t('userForm.channelSetupStepPermission') }}
              </li>
              <li class="step" :class="{ 'step-primary': groupCollaborationSubmitted }">
                {{ t('userForm.channelSetupStepCollaboration') }}
              </li>
            </ul>

            <div v-if="!registrationSession" class="rounded-lg border border-dashed border-base-300 p-5 text-center">
              <QrCode :size="36" class="mx-auto mb-3 text-primary" />
              <button
                type="button"
                class="btn btn-primary btn-sm"
                :class="{ loading: registrationStarting }"
                :disabled="registrationStarting || channelSaving"
                @click="startFeishuRegistration"
              >{{ feishuBound ? t('userForm.channelAutoReplaceBtn') : t('userForm.channelAutoCreateBtn') }}</button>
              <p v-if="feishuBound" class="mt-2 text-xs text-warning">
                {{ t('userForm.channelAutoReplaceHint') }}
              </p>
            </div>

            <div v-else class="rounded-lg border border-base-300 p-4">
              <div v-if="registrationQrDataUrl && registrationCanScan" class="text-center">
                <img
                  :src="registrationQrDataUrl"
                  :alt="t('userForm.channelQrAlt')"
                  class="mx-auto h-48 w-48 rounded-lg bg-white p-2"
                />
                <p class="mt-2 text-xs text-base-content/60">
                  {{ t('userForm.channelQrExpires', { seconds: registrationSecondsLeft }) }}
                </p>
              </div>

              <div class="mt-3 flex items-center justify-center gap-2 text-sm">
                <span
                  class="loading loading-spinner loading-sm"
                  v-if="registrationInProgress"
                ></span>
                <CheckCircle v-else-if="registrationSession.status === 'bound'" :size="18" class="text-success" />
                <XCircle v-else :size="18" class="text-error" />
                <span>{{ registrationStatusText }}</span>
              </div>

              <p v-if="registrationSession.errorMessage" class="mt-2 text-center text-xs text-error">
                {{ registrationSession.errorMessage }}
              </p>
              <p v-if="registrationSession.appId" class="mt-2 text-center font-mono text-xs text-base-content/60">
                {{ registrationSession.appId }}
              </p>

              <div class="mt-4 flex flex-wrap justify-center gap-2">
                <button
                  v-if="registrationSession.verificationUrl && registrationCanScan"
                  type="button"
                  class="btn btn-primary btn-sm gap-1"
                  @click="openFeishuAuthorization"
                ><ExternalLink :size="13" />{{ t('userForm.channelOpenFeishuBtn') }}</button>
                <button
                  v-if="registrationInProgress"
                  type="button"
                  class="btn btn-ghost btn-sm"
                  @click="cancelFeishuRegistration()"
                >{{ t('common.cancel') }}</button>
                <button
                  v-if="registrationTerminal && registrationSession.status !== 'bound'"
                  type="button"
                  class="btn btn-outline btn-sm"
                  @click="resetFeishuRegistration"
                >{{ t('userForm.channelRetryBtn') }}</button>
              </div>
            </div>

            <div v-if="feishuBound" class="rounded-lg border border-base-300 p-4">
              <div class="flex items-start gap-3">
                <CheckCircle v-if="managementPermissionSubmitted" :size="18" class="mt-0.5 shrink-0 text-success" />
                <span v-else class="badge badge-primary badge-sm">3</span>
                <div class="min-w-0 flex-1">
                  <p class="text-sm font-medium">{{ t('userForm.channelPermissionStepTitle') }}</p>
                  <p class="mt-1 text-xs leading-5 text-base-content/65">
                    {{ managementPermissionSubmitted
                      ? t('userForm.channelPermissionSubmittedDesc')
                      : t('userForm.channelPermissionStepDesc') }}
                  </p>

                  <div v-if="permissionQrDataUrl && permissionCanScan" class="mt-3 text-center">
                    <img
                      :src="permissionQrDataUrl"
                      :alt="t('userForm.channelPermissionQrAlt')"
                      class="mx-auto h-40 w-40 rounded-lg bg-white p-2"
                    />
                    <p class="mt-2 text-xs text-base-content/60">
                      {{ t('userForm.channelQrExpires', { seconds: permissionSecondsLeft }) }}
                    </p>
                  </div>
                  <p v-if="permissionSession?.errorMessage" class="mt-2 text-xs text-error">
                    {{ permissionSession.errorMessage }}
                  </p>

                  <div v-if="!managementPermissionSubmitted" class="mt-3 flex flex-wrap gap-2">
                    <button
                      v-if="!permissionSession || permissionTerminal"
                      type="button"
                      class="btn btn-primary btn-xs"
                      :class="{ loading: permissionStarting }"
                      :disabled="permissionStarting"
                      @click="startManagementPermissionRequest"
                    >{{ t('userForm.channelPermissionStartBtn') }}</button>
                    <button
                      v-if="permissionSession?.verificationUrl && permissionCanScan"
                      type="button"
                      class="btn btn-outline btn-xs gap-1"
                      @click="openManagementPermissionAuthorization"
                    ><ExternalLink :size="12" />{{ t('userForm.channelOpenFeishuBtn') }}</button>
                  </div>
                </div>
              </div>
            </div>

            <div v-if="feishuBound" class="rounded-lg border border-base-300 p-4">
              <div class="flex items-start gap-3">
                <CheckCircle v-if="groupCollaborationSubmitted" :size="18" class="mt-0.5 shrink-0 text-success" />
                <span v-else class="badge badge-ghost badge-sm">4</span>
                <div class="min-w-0 flex-1">
                  <p class="text-sm font-medium">{{ t('userForm.channelCollaborationStepTitle') }}</p>
                  <p class="mt-1 text-xs leading-5 text-base-content/65">
                    {{ groupCollaborationSubmitted
                      ? t('userForm.channelCollaborationSubmittedDesc')
                      : t('userForm.channelCollaborationStepDesc') }}
                  </p>
                  <button
                    v-if="!groupCollaborationSubmitted"
                    type="button"
                    class="btn btn-primary btn-xs mt-3"
                    :class="{ loading: collaborationSubmitting }"
                    :disabled="!managementPermissionSubmitted || collaborationSubmitting"
                    @click="submitGroupCollaborationConfig"
                  >{{ t('userForm.channelCollaborationSubmitBtn') }}</button>
                </div>
              </div>
            </div>
          </div>

          <!-- 手动绑定已有应用 -->
          <div v-else class="space-y-3">
            <div class="form-control">
              <label class="label label-text text-xs">{{ t('userForm.channelAppId') }}</label>
              <input
                v-model="channelForm.appId"
                type="text"
                class="input input-bordered input-sm font-mono"
                :placeholder="t('userForm.channelAppIdPlaceholder')"
                autocomplete="off"
              />
            </div>
            <div class="form-control">
              <label class="label label-text text-xs">{{ t('userForm.channelAppSecret') }}</label>
              <input
                v-model="channelForm.appSecret"
                type="password"
                class="input input-bordered input-sm font-mono"
                :placeholder="feishuBound ? t('userForm.channelAppSecretPlaceholder') : t('userForm.channelAppSecretNewPlaceholder')"
                autocomplete="new-password"
              />
            </div>
          </div>

          <div v-if="feishuBound" class="mt-4 rounded-lg border border-base-300 p-4">
            <div class="flex items-start gap-3">
              <CheckCircle v-if="feishuBotIdentityVerified" :size="18" class="mt-0.5 shrink-0 text-success" />
              <AlertTriangle v-else :size="18" class="mt-0.5 shrink-0 text-warning" />
              <div class="min-w-0 flex-1">
                <p class="text-sm font-medium">{{ t('userForm.channelBotIdentityTitle') }}</p>
                <p class="mt-1 text-xs leading-5 text-base-content/65">
                  {{ feishuBotIdentityVerified
                    ? t('userForm.channelBotIdentityVerifiedDesc')
                    : t('userForm.channelBotIdentityUnverifiedDesc') }}
                </p>
                <p v-if="feishuBotUnionIdMasked" class="mt-1 font-mono text-xs text-base-content/50">
                  {{ feishuBotUnionIdMasked }}
                </p>
                <p v-if="botIdentitySession && botIdentityInProgress" class="mt-2 text-xs text-info">
                  {{ botIdentityStatusText }}
                </p>
                <p v-if="botIdentitySession?.errorMessage" class="mt-2 text-xs text-error">
                  {{ botIdentitySession.errorMessage }}
                </p>
                <button
                  type="button"
                  class="btn btn-primary btn-xs mt-3"
                  :class="{ loading: botIdentityStarting || botIdentityInProgress }"
                  :disabled="botIdentityStarting || botIdentityInProgress"
                  @click="startBotIdentityVerification"
                >{{ feishuBotIdentityVerified
                  ? t('userForm.channelBotIdentityReverifyBtn')
                  : t('userForm.channelBotIdentityVerifyBtn') }}</button>
              </div>
            </div>
          </div>

          <div v-if="channelError" class="alert alert-error py-2 text-sm mt-3">{{ channelError }}</div>

          <div class="flex justify-end gap-2 mt-4">
            <button
              v-if="feishuBound"
              type="button"
              class="btn btn-outline btn-error btn-sm"
              :disabled="channelSaving || registrationInProgress"
              @click="unbindFeishu"
            >{{ t('userForm.channelUnbindBtn') }}</button>
            <button
              v-if="channelMode === 'manual'"
              type="button"
              class="btn btn-primary btn-sm"
              :disabled="channelSaving || !channelForm.appId || !channelForm.appSecret"
              @click="saveFeishuBinding"
            >{{ channelSaving ? t('common.saving') : t('userForm.channelSaveBtn') }}</button>
          </div>
        </div>
      </template>

      <div class="modal-action mt-4">
        <button class="btn btn-ghost btn-sm" @click="closeChannelModal">{{ t('common.close') }}</button>
      </div>
    </div>
    <div class="modal-backdrop" @click="closeChannelModal"></div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, nextTick, watch, onMounted, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { viewerAdminApi as adminApi } from '@/composables/api'
import { useAdminWebSocket } from '@/composables/useAdminWebSocket'
import { useApiError } from '@/composables/useApiError'
import { useToast } from '@/composables/useToast'
import { useAuthStore } from '@/stores/auth'
import { AGENT_LANG_OPTIONS, DEFAULT_AGENT_LANG, isAgentLang, type AgentLang } from '@/i18n/constants'
import { isEnvVarDynamic, type AdminUserFull, type AgentTemplate, type DeptNode, type EnvVarDynamic, type PairingOffer, type ToolkitConfigEntry } from '@/types'

const { t, te } = useI18n()
const { apiErrorMessage } = useApiError()
const toast = useToast()
const router  = useRouter()
const auth    = useAuthStore()
const isAdmin = computed(() => auth.adminViewerKind === 'admin')

const moreMenuUser = ref<AdminUserFull | null>(null)
const credentialUser = ref<AdminUserFull | null>(null)
const moreMenuRef = ref<HTMLElement | null>(null)
const moreMenuStyle = ref<Record<'left' | 'top', string>>({ left: '0px', top: '0px' })

/** 关闭挂载在页面顶层的成员更多操作菜单。 */
function closeMoreMenu(): void {
  moreMenuUser.value = null
}

/** 打开成员更多操作菜单，并在视口空间不足时自动改为向上展开。 */
async function toggleMoreMenu(user: AdminUserFull, event: MouseEvent): Promise<void> {
  if (moreMenuUser.value?.id === user.id) {
    closeMoreMenu()
    return
  }

  const triggerRect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  moreMenuUser.value = user
  moreMenuStyle.value = { left: `${triggerRect.left}px`, top: `${triggerRect.bottom + 4}px` }
  await nextTick()

  const menuRect = moreMenuRef.value?.getBoundingClientRect()
  if (!menuRect) return
  const viewportPadding = 8
  const left = Math.min(
    window.innerWidth - menuRect.width - viewportPadding,
    Math.max(viewportPadding, triggerRect.right - menuRect.width),
  )
  const top = triggerRect.bottom + menuRect.height + viewportPadding <= window.innerHeight
    ? triggerRect.bottom + 4
    : triggerRect.top - menuRect.height - 4
  moreMenuStyle.value = {
    left: `${left}px`,
    top: `${Math.max(viewportPadding, top)}px`,
  }
}

import MarkdownEditor from '@/components/MarkdownEditor.vue'
import MarkdownBody from '@/components/MarkdownBody.vue'
import AgentCredentialsModal from '@/components/AgentCredentialsModal.vue'
import AdminPagination from '@/components/AdminPagination.vue'
import AdminTable from '@/components/AdminTable.vue'
import CompanySelector from '@/components/CompanySelector.vue'
import ToolkitParamsForm from '@/components/ToolkitParamsForm.vue'
import LogEditor from '@/components/LogEditor.vue'
import { appendSabioMeta, buildSabioMeta } from '@sanguinius/sabio-client-sdk'
import { toDataURL } from 'qrcode'
import { Bot, User, Bell, MessageSquare, Wrench, Brain, Upload, Trash2, Package, X, Check, QrCode, Copy, ExternalLink, Container, Box, RefreshCw, TriangleAlert, Download, Play, Square, RotateCcw, CheckCircle, XCircle, Send, Radio, ScrollText, Ellipsis, KeyRound } from 'lucide-vue-next'

const markdownPersonaRef = ref<InstanceType<typeof MarkdownEditor>>()
const markdownMemoryRef  = ref<InstanceType<typeof MarkdownEditor>>()
const markdownRulesRef   = ref<InstanceType<typeof MarkdownEditor>>()

// Agent 模版列表
const agentTemplates   = ref<AgentTemplate[]>([])

interface UserForm {
  id: string
  name: string
  kind: 'agent' | 'person'
  password: string
  runtime: string       // agent 必填；空字符串表示尚未选择
  company_id: string | null
  visibility_mode: 'default' | 'company'
}

/** 服务端运行时注册表对管理端公开的能力描述。 */
interface AgentRuntimeDefinition {
  id: string
  label: string
  personCreatable: boolean
  publicRegistrable: boolean
  allowedLaunchModes: readonly ('container' | 'native')[]
  defaultLaunchMode: 'container' | 'native'
  managedContainerRuntime: 'agno' | 'paseo' | null
}

interface EditForm {
  id:              string
  name:            string
  kind:            'agent' | 'person' | 'system'
  password:        string
  avatar:          string | null
  template_id:     string | null
  runtime:         string | null  // 只读，用于展示
  runtime_version: string | null  // 只读，用于展示
  launch_mode:     'container' | 'native'
  visibility_mode: 'default' | 'company'
  company_id:      string | null
  lang:            AgentLang
}

const users      = ref<AdminUserFull[]>([])
const total      = ref(0)
const page       = ref(1)
const pageSize   = ref(20)
const keyword    = ref('')
const personaDefault    = ref('')
const rulesDefault      = ref('')
const filterCompanyId   = ref<string | null>(null)
const filterKind        = ref('agent')
const filterRuntime     = ref('')
const filterLaunchMode  = ref('')
const filterMembership  = ref('')
const runtimeDefinitions = ref<AgentRuntimeDefinition[]>([])
const companyNameMap    = ref<Map<string, string>>(new Map())
const copiedTokenUserId = ref<string | null>(null)
let copiedTokenTimer: ReturnType<typeof setTimeout> | null = null

const visibleRuntimes = computed(() => runtimeDefinitions.value.filter(runtime => runtime.id !== 'paseo'))

const createRuntimeOptions = computed(() => visibleRuntimes.value
  .filter(definition => definition.allowedLaunchModes.length > 0)
  .filter(definition => isAdmin.value || definition.personCreatable)
  .map(definition => ({ value: definition.id, label: definition.label })))

const runtimeFilterOptions = computed(() => visibleRuntimes.value
  .map(definition => ({ value: definition.id, label: definition.label })))

function isContainerManagedAgent(u: Pick<AdminUserFull, 'kind' | 'runtime' | 'launch_mode'>): boolean {
  const definition = runtimeDefinitions.value.find(item => item.id === u.runtime)
  return u.kind === 'agent' && definition?.managedContainerRuntime != null && u.launch_mode === 'container'
}

function isSelectableAgent(u: Pick<AdminUserFull, 'kind' | 'runtime' | 'launch_mode'>): boolean {
  const definition = runtimeDefinitions.value.find(item => item.id === u.runtime)
  return u.kind === 'agent' && definition?.managedContainerRuntime != null
}

function maskToken(token: string): string {
  if (token.length <= 4) return `${token.slice(0, 2)}${'*'.repeat(Math.max(token.length - 2, 0))}`
  const head = token.slice(0, 6)
  const tail = token.slice(-4)
  const maskedLength = Math.max(token.length - head.length - tail.length, 4)
  return `${head}${'*'.repeat(maskedLength)}${tail}`
}

function displayApiToken(token: string): string {
  return token.includes('*') ? token : maskToken(token)
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.left = '-9999px'
    document.body.appendChild(ta)
    ta.select()
    document.execCommand('copy')
    document.body.removeChild(ta)
  }
}

async function copyAgentToken(user: AdminUserFull): Promise<void> {
  if (!user.api_token) return
  const res = await adminApi.get<{ api_token: string }>(`/admin/users/${user.id}/api-token`)
  await copyText(res.api_token)
  copiedTokenUserId.value = user.id
  if (copiedTokenTimer) clearTimeout(copiedTokenTimer)
  copiedTokenTimer = setTimeout(() => { copiedTokenUserId.value = null }, 2000)
}

// ── 新增 ──────────────────────────────────────────────────
const showCreate  = ref(false)
const creating    = ref(false)
const createError = ref('')

function openCreate(): void {
  form.value       = defaultForm()
  createError.value = ''
  showCreate.value  = true
}
function defaultForm(): UserForm {
  return { id: '', name: '', kind: 'agent', password: '', runtime: '', company_id: isAdmin.value ? null : (auth.adminUser?.default_company_id ?? null), visibility_mode: 'default' }
}
const form        = ref<UserForm>(defaultForm())

// ── Paseo 配对弹层 ────────────────────────────────────────
const showPairing    = ref(false)
const pairingUser    = ref<AdminUserFull | null>(null)
const pairingOffer   = ref<PairingOffer | null>(null)
const pairingLoading = ref(false)
const pairingError   = ref('')
const pairingCopied  = ref(false)
let pairingCopyTimer: ReturnType<typeof setTimeout> | null = null

/** 剥掉 ANSI 转义码（终端颜色/样式），避免在 <pre> 里显示乱码 */
function stripAnsi(str: string): string {
  // eslint-disable-next-line no-control-regex
  return str.replace(/\x1b\[[0-9;]*m/g, '')
}

async function openPairingModal(u: AdminUserFull): Promise<void> {
  if (!canOpenPaseoUI(u)) return
  pairingUser.value   = u
  pairingOffer.value  = null
  pairingError.value  = ''
  pairingCopied.value = false
  showPairing.value   = true
  pairingLoading.value = true
  try {
    const data = await adminApi.get<PairingOffer>(`/agents/${u.id}/pairing`)
    if (data.qr) data.qr = stripAnsi(data.qr)
    pairingOffer.value = data
  } catch (e) {
    // 404 = agent 还没上报过，显示"暂无"提示即可；其他错误才展示
    if ((e as { status?: number })?.status !== 404) pairingError.value = apiErrorMessage(e)
  } finally {
    pairingLoading.value = false
  }
}

function canOpenPaseoUI(u: AdminUserFull): boolean {
  return u.runtime === 'paseo' && wsConnectedMap.value.get(u.id) === true && Boolean(u.pairingOffer?.url)
}

async function copyPairingUrl(): Promise<void> {
  if (!pairingOffer.value?.url) return
  try {
    await navigator.clipboard.writeText(pairingOffer.value.url)
    pairingCopied.value = true
    if (pairingCopyTimer) clearTimeout(pairingCopyTimer)
    pairingCopyTimer = setTimeout(() => { pairingCopied.value = false }, 2000)
  } catch { /* ignore */ }
}

// ── 编辑 ──────────────────────────────────────────────────
const showEdit      = ref(false)
const editing       = ref(false)
const editError     = ref('')
const editSavedTip  = ref(false)
const editTab       = ref<'basic' | 'persona' | 'toolkits' | 'memory' | 'rules' | 'imageParams'>('basic')
const editForm      = ref<EditForm>({ id: '', name: '', kind: 'agent', password: '', avatar: null, template_id: null, runtime: null, runtime_version: null, launch_mode: 'container', visibility_mode: 'default', company_id: null, lang: DEFAULT_AGENT_LANG })

function isEditContainerManagedAgent(): boolean {
  return editForm.value.kind === 'agent' && (editForm.value.runtime === 'agno' || editForm.value.runtime === 'paseo') && editForm.value.launch_mode === 'container'
}

// ── tooltip ───────────────────────────────────────────────
const tooltipVisible = ref(false)
const tooltipX       = ref(0)
const tooltipY       = ref(0)
const tooltipText    = ref('')
const tooltipEl      = ref<HTMLElement | null>(null)
let tooltipTimer: ReturnType<typeof setTimeout> | null = null

function showTooltip(event: MouseEvent, text: string): void {
  clearTooltipTimer()
  const rect = (event.target as HTMLElement).getBoundingClientRect()
  tooltipText.value = text
  tooltipVisible.value = true

  requestAnimationFrame(() => {
    const el = tooltipEl.value
    if (!el) return
    // 气泡水平居中对准问号，整体位于问号上方，留出 6px 间隙
    tooltipX.value = rect.left + rect.width / 2 - el.offsetWidth / 2
    tooltipY.value = rect.top - el.offsetHeight - 6
  })
}

function clearTooltipTimer(): void {
  if (tooltipTimer) {
    clearTimeout(tooltipTimer)
    tooltipTimer = null
  }
}

function scheduleHideTooltip(): void {
  clearTooltipTimer()
  tooltipTimer = setTimeout(() => {
    tooltipVisible.value = false
    tooltipTimer = null
  }, 100)
}
const editPersonaVal = ref('')
const hasUserPersona  = ref(false) // 用户是否保存过自定义 persona
const editMemoryVal  = ref('')     // 初始记忆编辑内容
const editRulesVal   = ref('')     // 成员级工作守则编辑内容
const editDeptRuleItems = ref<Array<{ id: string; name: string; rules: string }>>([])
const editDeptRulesLoading = ref(false)
const editDeptRulesError = ref('')

// ── 工具配置 ──────────────────────────────────────────────
const toolkitConfigs   = ref<ToolkitConfigEntry[]>([])
const toolkitLoading   = ref(false)
const toolkitConfigError = ref('')
const toolkitActionLoadingKey = ref<string | null>(null)
const selectedEditTemplate = computed(() => agentTemplates.value.find(t => t.id === editForm.value.template_id) ?? null)
const selectedEditTemplateToolCount = computed(() => selectedEditTemplate.value?.toolkits?.length ?? 0)
const showToolkitRuntimeVersionHint = computed(() =>
  editForm.value.kind === 'agent' &&
  Boolean(editForm.value.template_id) &&
  selectedEditTemplateToolCount.value > 0 &&
  !editForm.value.runtime_version &&
  toolkitConfigs.value.length === 0 &&
  !toolkitLoading.value &&
  !toolkitConfigError.value
)

// ── 镜像参数（agno / paseo 成员级环境变量覆盖） ─────────────────────
interface GlobalEnvVar {
  key: string
  value: string
  secret: boolean
  dynamic: EnvVarDynamic  // 非空时是动态注入，不允许成员级覆盖
  description: string  // 变量描述
}

function normalizeGlobalEnvVar(value: Partial<GlobalEnvVar>): GlobalEnvVar {
  return {
    key: typeof value.key === 'string' ? value.key : '',
    value: typeof value.value === 'string' ? value.value : '',
    secret: value.secret === true,
    dynamic: isEnvVarDynamic(value.dynamic) ? value.dynamic : '',
    description: typeof value.description === 'string' ? value.description : '',
  }
}

function imageParamPlaceholder(envVar: GlobalEnvVar): string {
  if (!envVar.value) return t('userForm.imageParamsPlaceholder')
  return envVar.secret ? t('userForm.imageParamsSecretPlaceholder') : envVar.value
}

const globalEnvVars      = ref<GlobalEnvVar[]>([])
const envOverrideValues  = ref<Record<string, string>>({})   // key → 覆盖值（空字符串=使用全局默认）
const imageParamsLoading = ref(false)

async function loadImageParams(runtime: 'agno' | 'paseo' = 'agno'): Promise<void> {
  imageParamsLoading.value = true
  try {
    const list = await adminApi.get<{ key: string; value: string }[]>('/admin/configs')
    const envKey = runtime === 'paseo' ? 'paseo.runtime.env' : 'agent.runtime.env'
    const envItem = list.find(i => i.key === envKey)
    if (envItem?.value) {
      try {
        globalEnvVars.value = (JSON.parse(envItem.value) as Partial<GlobalEnvVar>[]).map(normalizeGlobalEnvVar)
      } catch {
        globalEnvVars.value = []
      }
    } else {
      globalEnvVars.value = []
    }
  } finally {
    imageParamsLoading.value = false
  }
}

// ── 容器管理 ──────────────────────────────────────────────
// 后端 ContainerStatus 的前端镜像，包含 K8s 专用的 pending/stopping/image_pull_error/crash_loop/error。
type ContainerStatus = 'running' | 'stopped' | 'stopping' | 'not_found' | 'pending' | 'image_pull_error' | 'crash_loop' | 'error' | null

// K8s 运行时排障字段；Docker 运行时响应中通常为 null。
interface ContainerDetails {
  /** K8s reason，例如 ImagePullBackOff、CrashLoopBackOff、Unschedulable */
  reason: string | null
  /** K8s condition/container status message，用于展示更详细的失败原因 */
  message: string | null
  /** 当前用于日志和状态判断的最新 Pod 名称 */
  podName: string | null
  /** 当前成员对应的 Deployment 名称 */
  deploymentName: string | null
  /** Pod Ready condition；Docker 响应中通常为空 */
  ready: boolean | null
  /** agent 容器重启次数 */
  restartCount: number | null
  /** 当前运行时镜像 */
  image: string | null
}

const showContainer          = ref(false)
const containerUser          = ref<AdminUserFull | null>(null)
const containerStatus        = ref<ContainerStatus>(null)
const containerStatusLoading = ref(false)
const containerStarting      = ref(false)
const containerStopping      = ref(false)
const containerCleaning      = ref(false)
const containerOpError       = ref('')
const containerWarnings      = ref<string[]>([])
const containerDetails       = ref<ContainerDetails | null>(null)

// 列表中各 agno agent 的容器状态缓存（打开弹层时更新）
const containerStatusMap     = ref<Map<string, ContainerStatus>>(new Map())
const wsConnectedMap         = ref<Map<string, boolean>>(new Map())
const workStatusMap          = ref<Map<string, 'busy' | 'idle'>>(new Map())

const containerLogs           = ref<string[]>([])
const containerLogsLoading    = ref(false)
const containerLogsRealtime   = ref(false)
const containerLogsTail       = ref(200)
const containerLogsEditorRef  = ref<InstanceType<typeof LogEditor> | null>(null)
const containerLogsExporting  = ref(false)

let containerSSESource: EventSource | null = null
let containerSSEAbort: (() => void) | null = null
let containerStatusPollTimer: ReturnType<typeof setTimeout> | null = null
let containerStatusPollToken = 0

const { connected: adminWsConnected, onMessage: onAdminWsMessage } = useAdminWebSocket()
const removeAdminWsHandler = onAdminWsMessage((msg) => {
  if (msg.type === 'presence_snapshot') {
    const onlineIds = new Set(msg.onlineIds)
    const next = new Map<string, boolean>()
    for (const u of users.value) {
      if (u.kind === 'agent') next.set(u.id, onlineIds.has(u.id))
    }
    wsConnectedMap.value = next
    return
  }
  if (msg.type === 'agent_work_status_snapshot') {
    workStatusMap.value = new Map(Object.entries(msg.statuses))
    return
  }
  if (msg.type === 'agent_status_changed') {
    workStatusMap.value = new Map(workStatusMap.value).set(msg.agentId, msg.workStatus)
    return
  }
  if (msg.type !== 'presence') return
  const user = users.value.find(u => u.id === msg.userId)
  if (user?.kind !== 'agent') return
  wsConnectedMap.value = new Map(wsConnectedMap.value).set(msg.userId, msg.status === 'online')
})

watch(adminWsConnected, (connected) => {
  if (connected) return
  const next = new Map(wsConnectedMap.value)
  for (const u of users.value) {
    if (u.kind === 'agent') next.set(u.id, false)
  }
  wsConnectedMap.value = next
  workStatusMap.value = new Map()
})

/**
 * 生成当前弹窗成员的容器管理 API 前缀。
 *
 * @returns /admin/users/{userId}/container 路径。
 */
function containerApiBase(): string {
  return `/admin/users/${containerUser.value!.id}/container`
}

/**
 * 将后端容器状态枚举映射为本地化展示文案。
 *
 * @param status 后端返回的 ContainerStatus；undefined/null 时显示占位符。
 * @returns 当前语言环境下的状态文本。
 */
function containerStatusText(status: ContainerStatus | undefined): string {
  if (status === 'running') return t('userForm.containerStatusRunning')
  if (status === 'stopped') return t('userForm.containerStatusStopped')
  if (status === 'stopping') return t('userForm.containerStatusStopping')
  if (status === 'not_found') return t('userForm.containerStatusNotFound')
  if (status === 'pending') return t('userForm.containerStatusPending')
  if (status === 'image_pull_error') return t('userForm.containerStatusImagePullError')
  if (status === 'crash_loop') return t('userForm.containerStatusCrashLoop')
  if (status === 'error') return t('userForm.containerStatusError')
  return '—'
}

/**
 * 将后端容器状态枚举映射为 daisyUI badge class。
 *
 * @param status 后端返回的 ContainerStatus；undefined/null 时使用 ghost 样式。
 * @returns badge 颜色 class。
 */
function containerStatusBadgeClass(status: ContainerStatus | undefined): string {
  if (status === 'running') return 'badge-success'
  if (status === 'stopped') return 'badge-warning'
  if (status === 'stopping') return 'badge-warning'
  if (status === 'pending') return 'badge-info'
  if (status === 'image_pull_error' || status === 'crash_loop' || status === 'error') return 'badge-error'
  return 'badge-ghost'
}

function setContainerStatus(status: ContainerStatus): void {
  containerStatus.value = status
  if (containerUser.value) {
    containerStatusMap.value = new Map(containerStatusMap.value).set(containerUser.value.id, status)
  }
}

/**
 * 归一化容器详情字段。
 *
 * @param res 后端 status/start 接口响应中的 K8s 详情子集。
 */
function applyContainerDetails(res: Partial<ContainerDetails>): void {
  // 后端兼容 Docker/K8s 响应，缺省字段统一归一化为 null，模板只判断 null/非 null。
  containerDetails.value = {
    reason: res.reason ?? null,
    message: res.message ?? null,
    podName: res.podName ?? null,
    deploymentName: res.deploymentName ?? null,
    ready: res.ready ?? null,
    restartCount: res.restartCount ?? null,
    image: res.image ?? null,
  }
}

async function openContainerModal(u: AdminUserFull): Promise<void> {
  stopContainerStatusPolling()
  containerUser.value = u
  containerStatus.value = null
  containerOpError.value = ''
  containerWarnings.value = []
  containerDetails.value = null
  containerLogs.value = []
  containerLogsRealtime.value = true
  showContainer.value = true
  const status = await refreshContainerStatus()
  if (status === 'running') {
    await loadContainerLogs()
    startRealtimeLogs()
  } else if (status === 'pending') {
    pollContainerStatusUntil(isStartSettled, syncLogsAfterRunning)
  } else if (status === 'stopping') {
    pollContainerStatusUntil(isStopSettled, clearLogsAfterStopped)
  }
}

function closeContainerModal(): void {
  stopContainerStatusPolling()
  stopRealtimeLogs()
  containerLogsRealtime.value = false
  containerLogs.value = []
  containerStatus.value = null
  containerOpError.value = ''
  containerWarnings.value = []
  containerDetails.value = null
  containerUser.value = null
  showContainer.value = false
}

function handleContainerLogsKeydown(event: KeyboardEvent): void {
  if (!showContainer.value) return
  if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'f') return
  if (containerLogs.value.length === 0) return
  event.preventDefault()
  containerLogsEditorRef.value?.openFind()
}

async function refreshContainerStatus(showLoading = true): Promise<ContainerStatus | null> {
  if (showLoading) {
    containerStatusLoading.value = true
    containerOpError.value = ''
  }
  try {
    const res = await adminApi.get<{ status: string } & Partial<ContainerDetails>>(containerApiBase() + '/status')
    const nextStatus = res.status as ContainerStatus
    setContainerStatus(nextStatus)
    applyContainerDetails(res)
    return nextStatus
  } catch (e: any) {
    containerOpError.value = apiErrorMessage(e)
    return containerStatus.value
  } finally {
    if (showLoading) containerStatusLoading.value = false
  }
}

async function exportContainerLogs(): Promise<void> {
  if (!containerUser.value) return
  if (containerLogsExporting.value) return
  containerLogsExporting.value = true
  try {
    const url = `/api${containerApiBase()}/logs/export`
    const token = localStorage.getItem('tc_admin_token') ?? ''
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      throw new Error(err?.error ?? `HTTP ${res.status}`)
    }
    const blob = await res.blob()
    const objectUrl = URL.createObjectURL(blob)
    const a = document.createElement('a')
    const name = containerUser.value.name ?? 'container'
    a.href = objectUrl
    a.download = `${name}-logs-${Date.now()}.txt`
    a.click()
    URL.revokeObjectURL(objectUrl)
  } catch (e) {
    containerOpError.value = apiErrorMessage(e)
  } finally {
    containerLogsExporting.value = false
  }
}

async function startContainer(): Promise<void> {
  stopContainerStatusPolling()
  containerStarting.value = true
  containerOpError.value = ''
  containerWarnings.value = []
  setContainerStatus('pending')
  try {
    const res = await adminApi.post<{ status: string; warnings?: string[] } & Partial<ContainerDetails>>(containerApiBase() + '/start', {})
    setContainerStatus(res.status as ContainerStatus)
    applyContainerDetails(res)
    containerWarnings.value = res.warnings ?? []
    await loadContainerLogs()
    if (containerStatus.value === 'running') {
      startRealtimeLogs()
    } else if (containerStatus.value === 'pending') {
      pollContainerStatusUntil(isStartSettled, syncLogsAfterRunning)
    }
  } catch (e: any) {
    containerOpError.value = apiErrorMessage(e)
  } finally {
    containerStarting.value = false
  }
}

async function stopContainer(): Promise<void> {
  stopContainerStatusPolling()
  containerStopping.value = true
  containerOpError.value = ''
  // 停止前先关掉实时流
  stopRealtimeLogs()
  setContainerStatus('stopping')
  try {
    await adminApi.post(containerApiBase() + '/stop', {})
    pollContainerStatusUntil(isStopSettled, clearLogsAfterStopped)
  } catch (e: any) {
    containerOpError.value = apiErrorMessage(e)
    await refreshContainerStatus(false)
  } finally {
    containerStopping.value = false
  }
}

async function deleteContainerResources(): Promise<void> {
  if (!containerUser.value) return
  if (!confirm(t('userForm.containerCleanupConfirm'))) return
  stopContainerStatusPolling()
  containerCleaning.value = true
  containerOpError.value = ''
  stopRealtimeLogs()
  try {
    await adminApi.delete(containerApiBase() + '/resources')
    containerStatus.value = 'not_found'
    containerDetails.value = null
    if (containerUser.value) {
      containerStatusMap.value = new Map(containerStatusMap.value).set(containerUser.value.id, 'not_found')
    }
  } catch (e: any) {
    containerOpError.value = apiErrorMessage(e)
  } finally {
    containerCleaning.value = false
  }
}

async function loadContainerLogs(): Promise<void> {
  containerLogsLoading.value = true
  try {
    const res = await adminApi.get<{ lines: string[] }>(
      containerApiBase() + `/logs?tail=${containerLogsTail.value}`
    )
    containerLogs.value = res.lines
  } catch {
    // 容器不存在时日志为空，不报错
    containerLogs.value = []
  } finally {
    containerLogsLoading.value = false
  }
  await nextTick()
  scrollLogsToBottom()
}

function scrollLogsToBottom(): void {
  setTimeout(() => {
    containerLogsEditorRef.value?.scrollToBottom()
  }, 50)
}

function stopRealtimeLogs(): void {
  if (containerSSESource) {
    containerSSESource.close()
    containerSSESource = null
  }
  if (containerSSEAbort) {
    containerSSEAbort()
    containerSSEAbort = null
  }
}

function stopContainerStatusPolling(): void {
  containerStatusPollToken += 1
  if (containerStatusPollTimer) {
    clearTimeout(containerStatusPollTimer)
    containerStatusPollTimer = null
  }
}

function pollContainerStatusUntil(
  isDone: (status: ContainerStatus) => boolean,
  onDone?: (status: ContainerStatus) => Promise<void> | void,
): void {
  stopContainerStatusPolling()
  const token = containerStatusPollToken
  const startedAt = Date.now()
  const poll = async () => {
    if (token !== containerStatusPollToken || !showContainer.value || !containerUser.value) return
    const status = await refreshContainerStatus(false)
    if (token !== containerStatusPollToken) return
    if (isDone(status)) {
      containerStatusPollTimer = null
      await onDone?.(status)
      return
    }
    if (Date.now() - startedAt >= 120000) {
      containerStatusPollTimer = null
      return
    }
    containerStatusPollTimer = setTimeout(poll, 1500)
  }
  containerStatusPollTimer = setTimeout(poll, 1000)
}

function isStartSettled(status: ContainerStatus): boolean {
  return status === 'running' || status === 'image_pull_error' || status === 'crash_loop' || status === 'error' || status === 'stopped' || status === 'not_found'
}

function isStopSettled(status: ContainerStatus): boolean {
  return status === 'stopped' || status === 'not_found'
}

async function syncLogsAfterRunning(status: ContainerStatus): Promise<void> {
  if (status !== 'running') return
  await loadContainerLogs()
  startRealtimeLogs()
}

function clearLogsAfterStopped(status: ContainerStatus): void {
  if (status !== 'stopped' && status !== 'not_found') return
  containerDetails.value = null
  containerLogs.value = []
}

function startRealtimeLogs(): void {
  stopRealtimeLogs()
  const url = `/api${containerApiBase()}/logs/stream`
  // SSE 需要带 auth header，但 EventSource 不支持自定义 header
  // 改用 fetch + ReadableStream 方式
  const token = localStorage.getItem('tc_admin_token') ?? ''
  let aborted = false
  const controller = new AbortController()
  containerSSEAbort = () => { aborted = true; controller.abort() }

  fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    signal: controller.signal,
  }).then(async (resp) => {
    if (!resp.ok || !resp.body) return
    const reader = resp.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    while (true) {
      if (aborted) break
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const parts = buffer.split('\n\n')
      buffer = parts.pop() ?? ''
      for (const part of parts) {
        const dataLine = part.split('\n').find(l => l.startsWith('data:'))
        if (!dataLine) continue
        try {
          const line: string = JSON.parse(dataLine.slice(5).trim())
          if (line) {
            containerLogs.value.push(line)
            void nextTick(() => {
              containerLogsEditorRef.value?.scrollToBottomIfSticky()
            })
          }
        } catch { /* ignore */ }
      }
    }
  }).catch(() => { /* SSE 断开，忽略 */ })
}

function toggleRealtimeLogs(): void {
  if (containerLogsRealtime.value) {
    startRealtimeLogs()
  } else {
    stopRealtimeLogs()
    loadContainerLogs()
  }
}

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

type ToolkitExtraAction = NonNullable<ToolkitConfigEntry['extraAction']>

/** 执行 MCP 参数 schema 声明的额外操作。 */
async function executeToolkitExtraAction(tk: ToolkitConfigEntry, action: ToolkitExtraAction): Promise<void> {
  const actionKey = `${tk.id}:${action.method}:${action.url}`
  toolkitActionLoadingKey.value = actionKey
  try {
    await adminApi.post(action.url, {})
    toast.success(`${action.label}成功`)
  } catch (e) {
    const message = apiErrorMessage(e)
    editError.value = message
    toast.error(message, 8000)
  } finally {
    toolkitActionLoadingKey.value = null
  }
}

async function loadToolkitConfigs(): Promise<void> {
  if (!editForm.value.template_id) {
    toolkitConfigs.value = []
    return
  }
  toolkitLoading.value = true
  toolkitConfigError.value = ''
  try {
    const res = await adminApi.get<{ toolkits: ToolkitConfigEntry[] }>(`/admin/users/${editForm.value.id}/toolkit-configs?template_id=${encodeURIComponent(editForm.value.template_id!)}`)
    // 将 values 中为 undefined/null 的项用默认值填充（但保留已保存的值）
    for (const tk of res.toolkits) {
      for (const p of tk.constructor_params) {
        if (tk.values[p.name] === undefined) {
          tk.values[p.name] = p.default ?? undefined
        }
      }
    }
    toolkitConfigs.value = res.toolkits
  } catch (e) {
    toolkitConfigError.value = apiErrorMessage(e)
    toolkitConfigs.value = []
  } finally {
    toolkitLoading.value = false
  }
}

// Tab 切换到 toolkits 时懒加载（已有数据不重新请求，避免覆盖未提交的编辑）
watch(() => editTab.value, (tab) => {
  if (tab === 'toolkits' && editForm.value.kind === 'agent' && toolkitConfigs.value.length === 0) {
    loadToolkitConfigs()
  }
})

// ── 头像上传 ──────────────────────────────────────────────
const avatarPreview      = ref<string | null>(null)
const avatarUploading    = ref(false)
const avatarError        = ref('')
const avatarCleared      = ref(false)
const avatarUploadedToDB = ref(false)

async function loadEditDeptRules(u: AdminUserFull): Promise<void> {
  editDeptRuleItems.value = []
  editDeptRulesError.value = ''
  if (u.kind !== 'agent') return

  editDeptRulesLoading.value = true
  try {
    const qs = u.company_id ? `?company_id=${encodeURIComponent(u.company_id)}` : ''
    const tree = await adminApi.get<DeptNode[]>(`/admin/org/tree${qs}`)
    const items: Array<{ id: string; name: string; rules: string }> = []
    const seen = new Set<string>()

    function collect(nodes: DeptNode[]): void {
      for (const node of nodes) {
        const isRelated =
          node.leader?.id === u.id ||
          node.members.some(m => m.id === u.id)
        const rules = node.rules?.trim()
        if (isRelated && rules && !seen.has(node.id)) {
          seen.add(node.id)
          items.push({ id: node.id, name: node.name, rules })
        }
        collect(node.children)
      }
    }

    if (editForm.value.id !== u.id) return
    collect(tree)
    editDeptRuleItems.value = items
  } catch (e) {
    if (editForm.value.id !== u.id) return
    editDeptRulesError.value = apiErrorMessage(e)
  } finally {
    if (editForm.value.id === u.id) editDeptRulesLoading.value = false
  }
}

function resolveEditPersona(u: AdminUserFull): string {
  const templatePersona = agentTemplates.value.find(t => t.id === u.template_id)?.persona
    ?? u.template?.persona
  return u.persona ?? templatePersona ?? personaDefault.value
}

async function ensureEditPersonaSources(u: AdminUserFull): Promise<void> {
  const tasks: Promise<void>[] = []
  if (!personaDefault.value) tasks.push(loadPersonaDefault())
  if (u.kind === 'agent' && u.template_id && agentTemplates.value.length === 0) {
    tasks.push(loadAgentTemplates())
  }
  if (tasks.length > 0) await Promise.all(tasks)
}

async function openEdit(u: AdminUserFull): Promise<void> {
  await ensureEditPersonaSources(u).catch(() => undefined)
  const lang = isAgentLang(u.lang) ? u.lang : DEFAULT_AGENT_LANG
  editForm.value        = { id: u.id, name: u.name, kind: u.kind, password: '', avatar: u.avatar ?? null, template_id: u.template_id ?? null, runtime: u.runtime ?? null, runtime_version: u.runtime_version ?? null, launch_mode: u.launch_mode ?? 'container', visibility_mode: u.visibility_mode ?? 'default', company_id: u.company_id ?? null, lang }
  avatarPreview.value   = u.avatar ?? null
  avatarCleared.value   = false
  avatarUploadedToDB.value = false
  avatarError.value     = ''
  editError.value       = ''
  editSavedTip.value    = false
  toolkitActionLoadingKey.value = null
  editTab.value         = 'basic'
  // 人设：有个人配置用个人，否则用模版人设，再否则用系统默认
  hasUserPersona.value  = !!u.persona
  editPersonaVal.value  = resolveEditPersona(u)
  // 初始记忆
  editMemoryVal.value   = u.initial_memory ?? ''
  // 成员级工作守则
  editRulesVal.value    = u.rules_override ?? ''
  editDeptRuleItems.value = []
  editDeptRulesError.value = ''
  showEdit.value        = true
  // 初始化成员级环境变量覆盖
  envOverrideValues.value = u.agent_env_override ? { ...u.agent_env_override } : {}

  // 预加载模版列表（agent 才需要）
  if (u.kind === 'agent') {
    loadAgentTemplates()
    loadEditDeptRules(u)
    // 有模版时预加载工具参数配置（不能只靠 tab 懒加载或 watch，
    // 因为 watch 在两次打开相同 template_id 时不会触发）
    toolkitConfigs.value = []
    if (u.template_id) loadToolkitConfigs()
    // 容器托管 agno/paseo runtime：预加载全局 env 配置（用于镜像参数 tab）
    if (isContainerManagedAgent(u)) {
      globalEnvVars.value = []
      loadImageParams((u.runtime as 'agno' | 'paseo'))
    }
  }
}

async function handleAvatarUpload(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  avatarError.value    = ''
  avatarUploading.value = true
  try {
    const fd = new FormData()
    fd.append('file', file)
    const res = await adminApi.upload<{ avatar: string }>(`/admin/users/${editForm.value.id}/avatar`, fd)
    editForm.value.avatar    = res.avatar
    avatarPreview.value      = res.avatar
    avatarCleared.value      = false
    avatarUploadedToDB.value = true
  } catch (err) {
    avatarError.value = apiErrorMessage(err)
  } finally {
    avatarUploading.value = false
    input.value = ''
  }
}

function clearAvatar(): void {
  avatarPreview.value      = null
  editForm.value.avatar    = null
  avatarCleared.value      = true
  avatarUploadedToDB.value = false
}

async function handleEdit(): Promise<void> {
  editError.value = ''
  editing.value   = true
  try {
    if (!editForm.value.name.trim()) {
      editTab.value = 'basic'
      editError.value = t('userForm.displayNameRequired')
      editing.value = false
      return
    }

    // ── 工具配置必填校验 ──────────────────────────────────
    if (editTab.value === 'toolkits' && toolkitConfigs.value.length > 0) {
      const missing: string[] = []
      for (const tk of toolkitConfigs.value) {
        for (const p of tk.constructor_params) {
          if (p.required) {
            const v = tk.values[p.name]
            if (v === undefined || v === null || v === '') {
              missing.push(`${tk.name}.${p.name}`)
            }
          }
        }
      }
      if (missing.length > 0) {
        editError.value = t('userForm.toolkitRequiredMissingParams', { params: missing.join(', ') })
        editing.value = false
        return
      }
    }

    const body: Record<string, any> = { name: editForm.value.name.trim() }
    if (editForm.value.password)     body.password    = editForm.value.password
    if (avatarCleared.value)         body.avatar      = ''
    // template_id：始终传（null 表示解绑）
    body.template_id = editForm.value.template_id
    // 语言偏好（仅 agent）
    if (editForm.value.kind === 'agent') {
      body.lang = editForm.value.lang ?? DEFAULT_AGENT_LANG
      body.visibility_mode = editForm.value.visibility_mode
    }
    // 人设：有内容且不等于当前默认值（模版人设或系统默认）时才保存
    const personaContent  = editPersonaVal.value.trim()
    const currentTemplate = agentTemplates.value.find(t => t.id === editForm.value.template_id)
    const templatePersona = currentTemplate?.persona?.trim() ?? ''
    const effectiveDefault = templatePersona || personaDefault.value.trim()
    body.persona = (personaContent && personaContent !== effectiveDefault) ? personaContent : null
    // 初始记忆：有内容就保存，清空则传 null（清除记录）
    body.initial_memory = editMemoryVal.value.trim() || null
    // 成员级工作守则：清空则清除成员级配置；非空则追加到系统和部门守则之后
    const rulesContent = editRulesVal.value.trim()
    body.rules_override = rulesContent || null
    // toolkit_configs：按 toolkit_id → { param_name: value } 收集，过滤掉 undefined 和默认值
    const toolkitConfigsPayload: Record<string, Record<string, any>> = {}
    for (const tk of toolkitConfigs.value) {
      const tkValues: Record<string, any> = {}
      for (const p of tk.constructor_params) {
        const v = tk.values[p.name]
        if (v === undefined || v === null || v === '') continue
        const hasTemplateValue = tk.template_values?.[p.name] !== undefined && tk.template_values?.[p.name] !== null && tk.template_values?.[p.name] !== ''
        const baseline = hasTemplateValue ? tk.template_values?.[p.name] : p.default
        if (JSON.stringify(v) === JSON.stringify(baseline)) continue
        tkValues[p.name] = v
      }
      if (Object.keys(tkValues).length > 0) toolkitConfigsPayload[tk.id] = tkValues
    }
    body.toolkit_configs = Object.keys(toolkitConfigsPayload).length > 0 ? toolkitConfigsPayload : null
    // 成员级环境变量覆盖（agno / paseo）：过滤掉空字符串（空字符串=使用全局默认，不写入）
    if (isEditContainerManagedAgent()) {
      const overrides: Record<string, string> = {}
      for (const [k, v] of Object.entries(envOverrideValues.value)) {
        if (v.trim()) overrides[k] = v.trim()
      }
      body.agent_env_override = Object.keys(overrides).length > 0 ? overrides : null
    }
    await adminApi.patch(`/admin/users/${editForm.value.id}`, body)
    showEdit.value     = false
    editSavedTip.value = true
    setTimeout(() => { editSavedTip.value = false }, 3000)
    await loadUsers()
  } catch (e) {
    editError.value = apiErrorMessage(e)
  } finally {
    editing.value = false
  }
}

// ── 批量操作 ───────────────────────────────────────────────
/** 当前页中支持批量选择的 agent 列表 */
const selectableAgentsOnPage = computed(() =>
  users.value.filter(isSelectableAgent)
)

/** 当前页中支持容器管理的 agent 列表 */
const containerAgentsOnPage = computed(() =>
  users.value.filter(isContainerManagedAgent)
)

/** 选中的 userId 集合（仅当前页） */
const selectedIds = ref<Set<string>>(new Set())

function toggleSelect(userId: string): void {
  const next = new Set(selectedIds.value)
  if (next.has(userId)) next.delete(userId)
  else next.add(userId)
  selectedIds.value = next
}

function toggleSelectAll(e: Event): void {
  const checked = (e.target as HTMLInputElement).checked
  if (checked) {
    selectedIds.value = new Set(selectableAgentsOnPage.value.map(u => u.id))
  } else {
    clearSelectedUsers()
  }
}

function clearSelectedUsers(): void {
  selectedIds.value = new Set()
}

interface BatchResultItem {
  userId: string
  userName: string
  state: 'pending' | 'running' | 'done'
  ok: boolean
  error: string | null       // 原始英文错误文本（兜底展示）
  error_code: string | null  // 错误码，优先走 i18n
}

const showBatchProgress = ref(false)
const batchOperating    = ref(false)
const batchOpType       = ref<'start' | 'stop' | 'restart'>('start')
const batchResults      = ref<BatchResultItem[]>([])
const batchDoneCount    = computed(() => batchResults.value.filter(r => r.state === 'done').length)
const batchTotalCount   = computed(() => batchResults.value.length)
let batchStatusPollTimer: ReturnType<typeof setTimeout> | null = null
let batchStatusPollToken = 0

const selectedContainerIds = computed(() => {
  return [...selectedIds.value].filter(id => {
    const u = users.value.find(u => u.id === id)
    return Boolean(u && isContainerManagedAgent(u))
  })
})

// 当前选中中属于 agno / paseo runtime 的 agent id 集合，包含容器和非容器模式。
const selectedRuntimeAgentIds  = computed(() => {
  return [...selectedIds.value].filter(id => {
    const u = users.value.find(u => u.id === id)
    return Boolean(u && isSelectableAgent(u))
  })
})
const sendingRestart = ref(false)

async function batchOp(op: 'start' | 'stop' | 'restart'): Promise<void> {
  const ids = selectedContainerIds.value
  if (ids.length === 0) return

  if (op === 'stop' || op === 'restart') {
    const busyNames = ids
      .filter(id => workStatusMap.value.get(id) === 'busy')
      .map(id => users.value.find(u => u.id === id)?.name ?? id)
    if (busyNames.length > 0) {
      alert(t('users.agentBusyCannotRestart', { names: busyNames.join(', ') }))
      return
    }
  }

  batchOpType.value = op

  // 初始化进度列表（按选中顺序，从 users 列表中找名字）
  batchResults.value = ids.map(uid => ({
    userId: uid,
    userName: users.value.find(u => u.id === uid)?.name ?? uid,
    state: 'pending',
    ok: false,
    error: null,
    error_code: null,
  }))
  showBatchProgress.value = true
  batchOperating.value    = true

  // 逐条执行（保留进度展示效果，单次 API 调用后按结果更新）
  // 先全部标为 running
  batchResults.value = batchResults.value.map(r => ({ ...r, state: 'running' as const }))
  if (op === 'stop' || op === 'restart') {
    stopBatchStatusPolling()
    setContainerStatuses(ids, 'stopping')
  }

  try {
    const endpoint = op === 'start'
      ? '/admin/containers/batch-start'
      : op === 'stop'
        ? '/admin/containers/batch-stop'
        : '/admin/containers/batch-restart'

    const res = await adminApi.post<{
      results: { userId: string; ok: boolean; status: string | null; error: string | null; error_code: string | null }[]
    }>(endpoint, { userIds: ids })

    // 将结果逐条标为 done，并更新容器状态缓存
    const newStatusMap = new Map(containerStatusMap.value)
    const successfulIds: string[] = []
    batchResults.value = batchResults.value.map(item => {
      const r = res.results.find(x => x.userId === item.userId)
      if (!r) return { ...item, state: 'done' as const, ok: false, error: 'No response', error_code: 'containerNoResponse' }
      if (r.ok) {
        if (op === 'stop') {
          newStatusMap.set(item.userId, 'stopping' as ContainerStatus)
          successfulIds.push(item.userId)
        } else if (op === 'restart') {
          if (r.status) newStatusMap.set(item.userId, r.status as ContainerStatus)
          successfulIds.push(item.userId)
        } else if (r.status) {
          newStatusMap.set(item.userId, r.status as ContainerStatus)
        }
      }
      return { ...item, state: 'done' as const, ok: r.ok, error: r.error, error_code: r.error_code }
    })
    containerStatusMap.value = newStatusMap
    if (op === 'stop' && successfulIds.length > 0) {
      pollBatchContainerStatusesUntil(successfulIds, isStopSettled)
    } else if (op === 'restart' && successfulIds.length > 0) {
      pollBatchContainerStatusesUntil(successfulIds, isStartSettled)
    }
  } catch (e: any) {
    // 整体请求失败（网络/503 等）
    const errCode: string = (e?.response?.data?.error_code) ?? (e?.data?.error_code) ?? 'containerRequestFailed'
    const errMsg: string = (e?.response?.data?.error) ?? (e?.data?.error) ?? errCode
    batchResults.value = batchResults.value.map(r => ({
      ...r, state: 'done' as const, ok: false, error: errMsg, error_code: errCode,
    }))
  } finally {
    clearSelectedUsers()
    batchOperating.value = false
  }
}

function closeBatchProgress(): void {
  showBatchProgress.value = false
  clearSelectedUsers()
}

function setContainerStatuses(ids: string[], status: ContainerStatus): void {
  const next = new Map(containerStatusMap.value)
  for (const id of ids) next.set(id, status)
  containerStatusMap.value = next
}

function stopBatchStatusPolling(): void {
  batchStatusPollToken += 1
  if (batchStatusPollTimer) {
    clearTimeout(batchStatusPollTimer)
    batchStatusPollTimer = null
  }
}

function pollBatchContainerStatusesUntil(ids: string[], isDone: (status: ContainerStatus) => boolean): void {
  stopBatchStatusPolling()
  const token = batchStatusPollToken
  const startedAt = Date.now()
  const poll = async () => {
    if (token !== batchStatusPollToken) return
    await loadUsers()
    if (token !== batchStatusPollToken) return
    const allDone = ids.every(id => isDone(containerStatusMap.value.get(id) ?? null))
    if (allDone || Date.now() - startedAt >= 120000) {
      batchStatusPollTimer = null
      return
    }
    batchStatusPollTimer = setTimeout(poll, 1500)
  }
  batchStatusPollTimer = setTimeout(poll, 1000)
}

async function batchSendRestart(): Promise<void> {
  const ids = selectedRuntimeAgentIds.value
  if (ids.length === 0) return

  const busyNames = ids
    .filter(id => workStatusMap.value.get(id) === 'busy')
    .map(id => users.value.find(u => u.id === id)?.name ?? id)
  if (busyNames.length > 0) {
    alert(t('users.agentBusyCannotRestart', { names: busyNames.join(', ') }))
    return
  }

  if (!confirm(t('users.batchSendRestartConfirm', { count: ids.length }))) return
  sendingRestart.value = true
  try {
    // 重启广播写入可读说明 + agent command meta；机器判断只依赖 meta。
    await adminApi.post('/admin/broadcast', {
      target:  `user:${ids.join(',')}`,
      content: appendSabioMeta('重启命令', buildSabioMeta({ namespace: 'agent', fields: { command: 'restart' } })),
    })
    clearSelectedUsers()
    alert(t('users.batchSendRestartOk'))
  } catch {
    alert(t('users.batchSendRestartFailed'))
  } finally {
    sendingRestart.value = false
  }
}

// ── 加载 / 新增 / 删除 ────────────────────────────────────
/** 加载服务端运行时目录，作为筛选、创建和能力展示的唯一数据源。 */
async function loadRuntimeDefinitions(): Promise<void> {
  runtimeDefinitions.value = await adminApi.get<AgentRuntimeDefinition[]>('/admin/agent-runtimes')
}

async function loadUsers(): Promise<void> {
  const params = new URLSearchParams({
    page:     String(page.value),
    pageSize: String(pageSize.value),
    keyword:  keyword.value,
  })
  if (filterCompanyId.value) params.set('company_id', filterCompanyId.value)
  if (filterKind.value) params.set('kind', filterKind.value)
  if (filterRuntime.value) params.set('runtime', filterRuntime.value)
  if (filterLaunchMode.value) params.set('launch_mode', filterLaunchMode.value)
  if (filterMembership.value) params.set('membership', filterMembership.value)
  const res = await adminApi.get<{ list: AdminUserFull[]; total: number; page: number; pageSize: number }>(
    `/admin/users/paged?${params.toString()}`
  )
  users.value = res.list
  total.value = res.total
  const selectableIds = new Set(res.list.filter(isSelectableAgent).map(u => u.id))
  selectedIds.value = new Set([...selectedIds.value].filter(id => selectableIds.has(id)))
  // 将后端随列表返回的容器状态写入缓存（避免列表加载后再单独轮询）
  const newStatusMap = new Map(containerStatusMap.value)
  for (const u of res.list) {
    if (isContainerManagedAgent(u) && u.containerStatus !== undefined) {
      newStatusMap.set(u.id, u.containerStatus ?? null)
    }
  }
  containerStatusMap.value = newStatusMap
  const newWsConnectedMap = new Map(wsConnectedMap.value)
  for (const u of res.list) {
    if (u.kind === 'agent' && u.wsConnected !== undefined) {
      newWsConnectedMap.set(u.id, u.wsConnected === true)
    }
  }
  wsConnectedMap.value = newWsConnectedMap
  // 异步补充公司名映射
  const unknownIds = [...new Set(
    res.list
      .filter(u => u.kind === 'agent' && u.company_id && !companyNameMap.value.has(u.company_id ?? ''))
      .map(u => u.company_id as string)
  )]
  if (unknownIds.length > 0) {
    try {
      const allCompanies = await adminApi.get<{ id: string; name: string }[]>('/admin/companies')
      for (const c of allCompanies) companyNameMap.value.set(c.id, c.name)
    } catch { /* ignore */ }
  }
}

function search(): void { page.value = 1; clearSelectedUsers(); loadUsers() }
function resetSearch(): void {
  keyword.value = ''
  filterCompanyId.value = null
  filterKind.value = ''
  filterRuntime.value = ''
  filterLaunchMode.value = ''
  filterMembership.value = ''
  page.value = 1
  clearSelectedUsers()
  loadUsers()
}
function goPage(p: number): void { page.value = p; clearSelectedUsers(); loadUsers() }

function resetPersonaToDefault() {
  // 已绑定模版且模版有人设，恢复到模版人设；否则恢复系统默认
  const currentTemplate = agentTemplates.value.find(t => t.id === editForm.value.template_id)
  const val = currentTemplate?.persona ?? personaDefault.value
  editPersonaVal.value = val
  markdownPersonaRef.value?.forceSet(val)
}

// 切换模版时：
// 1. 若用户没有保存过自定义 persona，跟随新模版更新编辑区内容
// 2. 重新加载工具参数配置（模版不同，toolkit 也不同）
watch(() => editForm.value.template_id, (newId) => {
  if (!hasUserPersona.value) {
    const tpl = agentTemplates.value.find(t => t.id === newId)
    const val = tpl?.persona ?? personaDefault.value
    editPersonaVal.value = val
    markdownPersonaRef.value?.forceSet(val)
  }
  // 不管当前在哪个 tab，都要刷新 toolkitConfigs，切过去时直接显示最新数据
  loadToolkitConfigs()
})

async function loadAgentTemplates(): Promise<void> {
  if (agentTemplates.value.length > 0) return
  const list = await adminApi.get<AgentTemplate[]>('/admin/agent-templates')
  agentTemplates.value = list
}

async function loadPersonaDefault(): Promise<void> {
  const res = await adminApi.get<{ key: string; value: string }>('/admin/configs/persona.default')
  personaDefault.value = res.value ?? ''
}

async function loadRulesDefault(): Promise<void> {
  const res = await adminApi.get<{ key: string; value: string }>('/admin/configs/rules.default')
  rulesDefault.value = res.value ?? ''
}

async function handleCreate(): Promise<void> {
  createError.value = ''
  creating.value    = true
  try {
    if (!form.value.id.trim()) {
      createError.value = t('userForm.accountIdRequired')
      return
    }
    if (!form.value.name.trim()) {
      createError.value = t('userForm.displayNameRequired')
      return
    }
    if (form.value.kind === 'agent') {
      if (!form.value.runtime) {
        createError.value = t('userForm.runtimeSelectRequired')
        return
      }
      if (!isAdmin.value && !form.value.company_id) {
        createError.value = t('userForm.companyRequired')
        return
      }
    }
    if (form.value.kind === 'person' && !form.value.password) {
      createError.value = t('userForm.passwordRequired')
      return
    }
    const payload = isAdmin.value ? form.value : { ...form.value, kind: 'agent' as const }
    await adminApi.post('/admin/users', payload)
    showCreate.value = false
    form.value       = defaultForm()
    await loadUsers()
  } catch (e) {
    createError.value = apiErrorMessage(e)
  } finally {
    creating.value = false
  }
}

async function openChat(userId: string): Promise<void> {
  const chatUrl = router.resolve(`/chat/direct/${userId}`).href
  const chatWindow = window.open('', '_blank')
  if (!chatWindow) {
    console.warn('[openChat] 新窗口打开失败，可能被浏览器拦截')
    return
  }

  // 聊天平台未登录时，用 admin token 换取 chat token，自动登录后再跳转
  if (!auth.token) {
    try {
      const res = await adminApi.post<{ token: string; user: import('@/types').AuthUser }>(
        '/admin/auth/chat-token', {}
      )
      auth.token = res.token
      auth.user  = res.user
      localStorage.setItem('tc_token', res.token)
      localStorage.setItem('tc_user', JSON.stringify(res.user))
    } catch (e) {
      console.error('[openChat] 自动登录失败:', e)
      chatWindow.close()
      return
    }
  }
  chatWindow.location.href = chatUrl
}

async function deleteUser(u: AdminUserFull): Promise<void> {
  if (!confirm(t('users.confirmDelete', { id: u.name }))) return
  await adminApi.delete(`/admin/users/${u.id}`)
  await loadUsers()
}

// ── 消息渠道配置 modal ─────────────────────────────────────────

interface ChannelBinding {
  id: string
  channel: string
  external_id: string
  bot_identity?: {
    status: 'verified' | 'unverified'
    botUnionIdMasked?: string
  }
  config: Record<string, unknown> | null
}

type FeishuBotIdentityStatus = 'preparing' | 'sending' | 'waiting_reply' | 'completed' | 'timeout' | 'cancelled' | 'failed'

interface FeishuBotIdentitySession {
  verificationId: string
  agentId: string
  appId: string
  status: FeishuBotIdentityStatus
  expiresAt: number
  botUnionIdMasked?: string
  errorCode?: string
  errorMessage?: string
  createdAt: number
  updatedAt: number
}

type FeishuRegistrationStatus =
  | 'preparing'
  | 'waiting_scan'
  | 'authorizing'
  | 'binding'
  | 'verifying_bot_identity'
  | 'bound'
  | 'expired'
  | 'denied'
  | 'cancelled'
  | 'failed'

interface FeishuRegistrationSession {
  sessionId: string
  agentId: string
  status: FeishuRegistrationStatus
  verificationUrl?: string
  expiresAt?: number
  appId?: string
  botName?: string
  botUnionIdMasked?: string
  errorCode?: string
  errorMessage?: string
  createdAt: number
  updatedAt: number
}

type FeishuManagementPermissionStatus =
  | 'preparing'
  | 'waiting_scan'
  | 'authorizing'
  | 'submitted'
  | 'expired'
  | 'denied'
  | 'cancelled'
  | 'failed'

interface FeishuManagementPermissionSession {
  sessionId: string
  agentId: string
  appId: string
  status: FeishuManagementPermissionStatus
  verificationUrl?: string
  expiresAt?: number
  errorCode?: string
  errorMessage?: string
}

const showChannel    = ref(false)
const channelUser    = ref<AdminUserFull | null>(null)
const channelLoading = ref(false)
const channelSaving  = ref(false)
const channelError   = ref('')
const channelBindings = ref<ChannelBinding[]>([])
const channelForm    = ref({ appId: '', appSecret: '' })
const channelMode = ref<'auto' | 'manual'>('auto')
const registrationStarting = ref(false)
const registrationSession = ref<FeishuRegistrationSession | null>(null)
const registrationQrDataUrl = ref('')
const permissionStarting = ref(false)
const permissionSession = ref<FeishuManagementPermissionSession | null>(null)
const permissionQrDataUrl = ref('')
const collaborationSubmitting = ref(false)
const botIdentityStarting = ref(false)
const botIdentitySession = ref<FeishuBotIdentitySession | null>(null)
const registrationNow = ref(Date.now())
let registrationPollingTimer: ReturnType<typeof setInterval> | null = null
let registrationCountdownTimer: ReturnType<typeof setInterval> | null = null
let permissionPollingTimer: ReturnType<typeof setInterval> | null = null
let permissionCountdownTimer: ReturnType<typeof setInterval> | null = null
let botIdentityPollingTimer: ReturnType<typeof setInterval> | null = null

const feishuBinding = computed(() => channelBindings.value.find(binding => binding.channel === 'feishu') ?? null)
const feishuBound = computed(() => feishuBinding.value !== null)
const feishuBotIdentityVerified = computed(() => feishuBinding.value?.bot_identity?.status === 'verified')
const feishuBotUnionIdMasked = computed(() =>
  botIdentitySession.value?.botUnionIdMasked ?? feishuBinding.value?.bot_identity?.botUnionIdMasked ?? '',
)
const botIdentityInProgress = computed(() => {
  const status = botIdentitySession.value?.status
  return status ? ['preparing', 'sending', 'waiting_reply'].includes(status) : false
})
const botIdentityStatusText = computed(() => {
  switch (botIdentitySession.value?.status) {
    case 'preparing': return t('userForm.channelBotIdentityPreparing')
    case 'sending': return t('userForm.channelBotIdentitySending')
    case 'waiting_reply': return t('userForm.channelBotIdentityWaiting')
    case 'completed': return t('userForm.channelBotIdentityCompleted')
    case 'timeout': return t('userForm.channelBotIdentityTimeout')
    case 'cancelled': return t('userForm.channelBotIdentityCancelled')
    case 'failed': return t('userForm.channelBotIdentityFailed')
    default: return ''
  }
})
const managementPermissionSubmitted = computed(() =>
  typeof feishuBinding.value?.config?.managementPermissionSubmittedAt === 'number'
    || permissionSession.value?.status === 'submitted'
)
const groupCollaborationSubmitted = computed(() =>
  typeof feishuBinding.value?.config?.groupCollaborationSubmittedAt === 'number'
)

const registrationTerminal = computed(() => {
  const status = registrationSession.value?.status
  return status ? ['bound', 'expired', 'denied', 'cancelled', 'failed'].includes(status) : false
})

const registrationInProgress = computed(() => {
  const status = registrationSession.value?.status
  return status ? ['preparing', 'waiting_scan', 'authorizing', 'binding', 'verifying_bot_identity'].includes(status) : false
})

const registrationCanScan = computed(() => {
  const status = registrationSession.value?.status
  return status === 'waiting_scan' || status === 'authorizing'
})

const registrationSecondsLeft = computed(() => {
  const expiresAt = registrationSession.value?.expiresAt
  if (!expiresAt) return 0
  return Math.max(0, Math.ceil((expiresAt - registrationNow.value) / 1000))
})

const permissionTerminal = computed(() => {
  const status = permissionSession.value?.status
  return status ? ['submitted', 'expired', 'denied', 'cancelled', 'failed'].includes(status) : false
})

const permissionInProgress = computed(() => {
  const status = permissionSession.value?.status
  return status ? ['preparing', 'waiting_scan', 'authorizing'].includes(status) : false
})

const permissionCanScan = computed(() => {
  const status = permissionSession.value?.status
  return status === 'waiting_scan' || status === 'authorizing'
})

const permissionSecondsLeft = computed(() => {
  const expiresAt = permissionSession.value?.expiresAt
  if (!expiresAt) return 0
  return Math.max(0, Math.ceil((expiresAt - registrationNow.value) / 1000))
})

const registrationStatusText = computed(() => {
  switch (registrationSession.value?.status) {
    case 'preparing': return t('userForm.channelStatusPreparing')
    case 'waiting_scan': return t('userForm.channelStatusWaitingScan')
    case 'authorizing': return t('userForm.channelStatusAuthorizing')
    case 'binding': return t('userForm.channelStatusBinding')
    case 'verifying_bot_identity': return t('userForm.channelStatusVerifyingIdentity')
    case 'bound': return t('userForm.channelStatusBound')
    case 'expired': return t('userForm.channelStatusExpired')
    case 'denied': return t('userForm.channelStatusDenied')
    case 'cancelled': return t('userForm.channelStatusCancelled')
    case 'failed': return t('userForm.channelStatusFailed')
    default: return ''
  }
})

/** 读取当前 Agent 的全部渠道绑定，并回填手动配置表单。 */
async function refreshChannelBindings(userId: string): Promise<void> {
  const rows = await adminApi.get<ChannelBinding[]>(`/admin/users/${userId}/channel-bindings`)
  channelBindings.value = rows
  const feishu = rows.find(binding => binding.channel === 'feishu')
  if (feishu) {
    channelForm.value.appId = (feishu.config?.appId as string) ?? feishu.external_id
  }
}

async function openChannelModal(u: AdminUserFull): Promise<void> {
  clearFeishuRegistrationTimers()
  clearManagementPermissionTimers()
  clearBotIdentityPolling()
  channelUser.value = u
  channelError.value = ''
  channelForm.value = { appId: '', appSecret: '' }
  channelBindings.value = []
  channelMode.value = u.is_temporary ? 'manual' : 'auto'
  registrationSession.value = null
  registrationQrDataUrl.value = ''
  permissionSession.value = null
  permissionQrDataUrl.value = ''
  botIdentitySession.value = null
  showChannel.value = true
  channelLoading.value = true
  try {
    await refreshChannelBindings(u.id)
  } finally {
    channelLoading.value = false
  }
}

/** 启动飞书 SDK 一键注册，并开始轮询授权结果。 */
async function startFeishuRegistration(): Promise<void> {
  if (!channelUser.value || channelUser.value.is_temporary) return
  channelError.value = ''
  registrationStarting.value = true
  try {
    const session = await adminApi.post<FeishuRegistrationSession>(
      `/admin/users/${channelUser.value.id}/channel-bindings/feishu/registration-sessions`,
      {},
    )
    await applyFeishuRegistrationSession(session)
    startFeishuRegistrationTimers()
  } catch (error) {
    channelError.value = apiErrorMessage(error)
  } finally {
    registrationStarting.value = false
  }
}

/** 应用最新会话状态，并仅在 URL 变化时重新生成本地二维码。 */
async function applyFeishuRegistrationSession(session: FeishuRegistrationSession): Promise<void> {
  const previousUrl = registrationSession.value?.verificationUrl
  const previousStatus = registrationSession.value?.status
  registrationSession.value = session
  registrationNow.value = Date.now()
  if (session.verificationUrl && session.verificationUrl !== previousUrl) {
    registrationQrDataUrl.value = await toDataURL(session.verificationUrl, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 256,
    })
  }
  if (session.status === 'bound') {
    await refreshChannelBindings(session.agentId)
    clearFeishuRegistrationTimers()
  } else if (
    session.appId
    && (session.status === 'verifying_bot_identity' || registrationTerminal.value)
    && previousStatus !== session.status
  ) {
    await refreshChannelBindings(session.agentId)
    if (registrationTerminal.value) clearFeishuRegistrationTimers()
  } else if (registrationTerminal.value) {
    clearFeishuRegistrationTimers()
  }
}

/** 周期查询服务端注册状态，并更新二维码有效期倒计时。 */
function startFeishuRegistrationTimers(): void {
  clearFeishuRegistrationTimers()
  registrationCountdownTimer = setInterval(() => {
    registrationNow.value = Date.now()
  }, 1000)
  registrationPollingTimer = setInterval(() => {
    void pollFeishuRegistration()
  }, 1500)
}

/** 查询一次注册状态；弹层切换 Agent 后自动忽略旧会话结果。 */
async function pollFeishuRegistration(): Promise<void> {
  const session = registrationSession.value
  const user = channelUser.value
  if (!session || !user || registrationTerminal.value) return
  try {
    const latest = await adminApi.get<FeishuRegistrationSession>(
      `/admin/users/${user.id}/channel-bindings/feishu/registration-sessions/${session.sessionId}`,
    )
    if (registrationSession.value?.sessionId !== latest.sessionId || channelUser.value?.id !== latest.agentId) return
    await applyFeishuRegistrationSession(latest)
  } catch (error) {
    channelError.value = apiErrorMessage(error)
    clearFeishuRegistrationTimers()
  }
}

/** 主动取消注册，服务端会通过 AbortSignal 停止 SDK 轮询。 */
async function cancelFeishuRegistration(silent = false): Promise<void> {
  const session = registrationSession.value
  const user = channelUser.value
  if (!session || !user || registrationTerminal.value) return
  clearFeishuRegistrationTimers()
  try {
    const cancelled = await adminApi.delete<FeishuRegistrationSession>(
      `/admin/users/${user.id}/channel-bindings/feishu/registration-sessions/${session.sessionId}`,
    )
    if (!silent) await applyFeishuRegistrationSession(cancelled)
  } catch (error) {
    if (!silent) channelError.value = apiErrorMessage(error)
  }
}

/** 清理最终状态，允许用户重新发起扫码注册。 */
function resetFeishuRegistration(): void {
  clearFeishuRegistrationTimers()
  registrationSession.value = null
  registrationQrDataUrl.value = ''
  channelError.value = ''
}

/** 使用新窗口打开飞书授权页，无法扫码时也能完成确认。 */
function openFeishuAuthorization(): void {
  const url = registrationSession.value?.verificationUrl
  if (url) window.open(url, '_blank', 'noopener,noreferrer')
}

/** 为已绑定应用启动“修改应用信息”权限申请。 */
async function startManagementPermissionRequest(): Promise<void> {
  const user = channelUser.value
  if (!user || !feishuBound.value) return
  channelError.value = ''
  permissionStarting.value = true
  try {
    const session = await adminApi.post<FeishuManagementPermissionSession>(
      `/admin/users/${user.id}/channel-bindings/feishu/management-permission-sessions`,
      {},
    )
    await applyManagementPermissionSession(session)
    if (!permissionTerminal.value) startManagementPermissionTimers()
  } catch (error) {
    channelError.value = apiErrorMessage(error)
  } finally {
    permissionStarting.value = false
  }
}

/** 应用最新管理权限申请状态，并刷新持久化进度。 */
async function applyManagementPermissionSession(session: FeishuManagementPermissionSession): Promise<void> {
  const previousUrl = permissionSession.value?.verificationUrl
  permissionSession.value = session
  registrationNow.value = Date.now()
  if (session.verificationUrl && session.verificationUrl !== previousUrl) {
    permissionQrDataUrl.value = await toDataURL(session.verificationUrl, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 224,
    })
  }
  if (session.status === 'submitted') {
    await refreshChannelBindings(session.agentId)
    clearManagementPermissionTimers()
  } else if (permissionTerminal.value) {
    clearManagementPermissionTimers()
  }
}

/** 轮询管理权限申请状态并更新二维码倒计时。 */
function startManagementPermissionTimers(): void {
  clearManagementPermissionTimers()
  permissionCountdownTimer = setInterval(() => {
    registrationNow.value = Date.now()
  }, 1000)
  permissionPollingTimer = setInterval(() => {
    void pollManagementPermissionSession()
  }, 1500)
}

/** 查询一次管理权限申请状态。 */
async function pollManagementPermissionSession(): Promise<void> {
  const session = permissionSession.value
  const user = channelUser.value
  if (!session || !user || permissionTerminal.value) return
  try {
    const latest = await adminApi.get<FeishuManagementPermissionSession>(
      `/admin/users/${user.id}/channel-bindings/feishu/management-permission-sessions/${session.sessionId}`,
    )
    if (permissionSession.value?.sessionId !== latest.sessionId || channelUser.value?.id !== latest.agentId) return
    await applyManagementPermissionSession(latest)
  } catch (error) {
    channelError.value = apiErrorMessage(error)
    clearManagementPermissionTimers()
  }
}

/** 关闭弹层时取消未完成的管理权限申请。 */
async function cancelManagementPermissionRequest(): Promise<void> {
  const session = permissionSession.value
  const user = channelUser.value
  if (!session || !user || permissionTerminal.value) return
  clearManagementPermissionTimers()
  try {
    await adminApi.delete(
      `/admin/users/${user.id}/channel-bindings/feishu/management-permission-sessions/${session.sessionId}`,
    )
  } catch (error) {
    console.warn('[AdminUsers] failed to cancel Feishu management permission session', error)
  }
}

/** 使用新窗口打开管理权限申请授权页。 */
function openManagementPermissionAuthorization(): void {
  const url = permissionSession.value?.verificationUrl
  if (url) window.open(url, '_blank', 'noopener,noreferrer')
}

/** 管理权限审核通过后提交机器人群协作配置。 */
async function submitGroupCollaborationConfig(): Promise<void> {
  const user = channelUser.value
  if (!user || !managementPermissionSubmitted.value) return
  channelError.value = ''
  collaborationSubmitting.value = true
  try {
    await adminApi.post(
      `/admin/users/${user.id}/channel-bindings/feishu/group-collaboration`,
      {},
    )
    await refreshChannelBindings(user.id)
  } catch (error) {
    channelError.value = apiErrorMessage(error)
  } finally {
    collaborationSubmitting.value = false
  }
}

/** 切换配置方式；离开扫码模式时先终止未完成的注册，避免覆盖手动绑定。 */
async function selectChannelMode(mode: 'auto' | 'manual'): Promise<void> {
  if (mode === 'auto' && channelUser.value?.is_temporary) return
  if (channelMode.value === 'auto' && mode === 'manual' && registrationInProgress.value) {
    await cancelFeishuRegistration(true)
    resetFeishuRegistration()
  }
  if (channelMode.value === 'auto' && mode === 'manual' && permissionInProgress.value) {
    await cancelManagementPermissionRequest()
  }
  channelMode.value = mode
  channelError.value = ''
}

/** 关闭弹层前取消未完成注册，避免服务端继续占用轮询连接。 */
function closeChannelModal(): void {
  if (registrationInProgress.value) void cancelFeishuRegistration(true)
  if (permissionInProgress.value) void cancelManagementPermissionRequest()
  clearFeishuRegistrationTimers()
  clearManagementPermissionTimers()
  clearBotIdentityPolling()
  showChannel.value = false
}

/** 停止扫码状态和倒计时定时器。 */
function clearFeishuRegistrationTimers(): void {
  if (registrationPollingTimer) clearInterval(registrationPollingTimer)
  if (registrationCountdownTimer) clearInterval(registrationCountdownTimer)
  registrationPollingTimer = null
  registrationCountdownTimer = null
}

/** 停止管理权限申请状态与倒计时定时器。 */
function clearManagementPermissionTimers(): void {
  if (permissionPollingTimer) clearInterval(permissionPollingTimer)
  if (permissionCountdownTimer) clearInterval(permissionCountdownTimer)
  permissionPollingTimer = null
  permissionCountdownTimer = null
}

/** 创建正式 Bot 身份验证任务并轮询服务端结果。 */
async function startBotIdentityVerification(): Promise<void> {
  const user = channelUser.value
  if (!user || !feishuBound.value) return
  channelError.value = ''
  botIdentityStarting.value = true
  try {
    botIdentitySession.value = await adminApi.post<FeishuBotIdentitySession>(
      `/admin/users/${user.id}/channel-bindings/feishu/bot-identity-verifications`,
      {},
    )
    if (botIdentityInProgress.value) startBotIdentityPolling()
  } catch (error) {
    channelError.value = apiErrorMessage(error)
  } finally {
    botIdentityStarting.value = false
  }
}

/** 启动单一轮询定时器，避免重复点击产生并发查询。 */
function startBotIdentityPolling(): void {
  clearBotIdentityPolling()
  botIdentityPollingTimer = setInterval(() => void pollBotIdentityVerification(), 1200)
}

/** 拉取验证状态；完成后刷新绑定信息以更新已验证标记。 */
async function pollBotIdentityVerification(): Promise<void> {
  const user = channelUser.value
  const session = botIdentitySession.value
  if (!user || !session || !botIdentityInProgress.value) return
  try {
    const latest = await adminApi.get<FeishuBotIdentitySession>(
      `/admin/users/${user.id}/channel-bindings/feishu/bot-identity-verifications/${session.verificationId}`,
    )
    if (channelUser.value?.id !== latest.agentId || botIdentitySession.value?.verificationId !== latest.verificationId) return
    botIdentitySession.value = latest
    if (latest.status === 'completed') await refreshChannelBindings(user.id)
    if (!botIdentityInProgress.value) clearBotIdentityPolling()
  } catch (error) {
    channelError.value = apiErrorMessage(error)
    clearBotIdentityPolling()
  }
}

/** 停止 Bot 身份状态轮询。 */
function clearBotIdentityPolling(): void {
  if (botIdentityPollingTimer) clearInterval(botIdentityPollingTimer)
  botIdentityPollingTimer = null
}

async function saveFeishuBinding(): Promise<void> {
  if (!channelUser.value) return
  if (!channelForm.value.appId || !channelForm.value.appSecret) return
  channelError.value = ''
  channelSaving.value = true
  try {
    const result = await adminApi.put<{ ok: true; verification: FeishuBotIdentitySession }>(
      `/admin/users/${channelUser.value.id}/channel-bindings/feishu`, {
      appId:     channelForm.value.appId.trim(),
      appSecret: channelForm.value.appSecret.trim(),
      },
    )
    await refreshChannelBindings(channelUser.value.id)
    botIdentitySession.value = result.verification
    if (botIdentityInProgress.value) startBotIdentityPolling()
    channelForm.value.appSecret = ''
  } catch (e) {
    channelError.value = apiErrorMessage(e)
    if (channelUser.value) await refreshChannelBindings(channelUser.value.id)
  } finally {
    channelSaving.value = false
  }
}

async function unbindFeishu(): Promise<void> {
  if (!channelUser.value) return
  if (!confirm(t('userForm.channelUnbindConfirm'))) return
  channelError.value = ''
  channelSaving.value = true
  try {
    await adminApi.delete(`/admin/users/${channelUser.value.id}/channel-bindings/feishu`)
    channelBindings.value = channelBindings.value.filter(b => b.channel !== 'feishu')
    botIdentitySession.value = null
    clearBotIdentityPolling()
    channelForm.value = { appId: '', appSecret: '' }
  } catch (e) {
    channelError.value = apiErrorMessage(e)
  } finally {
    channelSaving.value = false
  }
}

function formatTime(ts: number | undefined): string {
  if (ts === undefined) return ''
  return new Date(ts).toLocaleDateString('zh-CN')
}

onMounted(async () => {
  window.addEventListener('keydown', handleContainerLogsKeydown)
  window.addEventListener('resize', closeMoreMenu)
  window.addEventListener('scroll', closeMoreMenu, true)
  document.addEventListener('click', closeMoreMenu)
  try {
    await loadRuntimeDefinitions()
  } catch (error) {
    console.error('[admin-users] failed to load agent runtime definitions', error)
  }
  void loadUsers()
  void loadPersonaDefault()
  void loadRulesDefault()
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleContainerLogsKeydown)
  window.removeEventListener('resize', closeMoreMenu)
  window.removeEventListener('scroll', closeMoreMenu, true)
  document.removeEventListener('click', closeMoreMenu)
  removeAdminWsHandler()
  if (copiedTokenTimer) clearTimeout(copiedTokenTimer)
  stopBatchStatusPolling()
  stopContainerStatusPolling()
  stopRealtimeLogs()
  if (registrationInProgress.value) void cancelFeishuRegistration(true)
  if (permissionInProgress.value) void cancelManagementPermissionRequest()
  clearFeishuRegistrationTimers()
  clearManagementPermissionTimers()
  clearBotIdentityPolling()
})
</script>
