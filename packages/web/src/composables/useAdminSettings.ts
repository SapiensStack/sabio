/**
 * useAdminSettings
 * 管理后台个性化配置，存储在 localStorage，跨会话持久化。
 *
 * 当前配置项：
 *   - orgSidebarWidth:  组织架构页左侧部门树面板宽度（px）
 */

import { ref, watch } from 'vue'

const STORAGE_KEY = 'sabio:admin-settings'

export interface AdminSettings {
  orgSidebarWidth: number
}

const DEFAULTS: AdminSettings = {
  orgSidebarWidth: 360,
}

function load(): AdminSettings {
  const result = { ...DEFAULTS }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      Object.assign(result, JSON.parse(raw))
    }
  } catch {
    /* ignore */
  }
  return result
}

function save(settings: AdminSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
  } catch {
    /* ignore */
  }
}

// 单例：全局共享同一份 reactive 设置
const settings = ref<AdminSettings>(load())

watch(settings, (val) => {
  save(val)
}, { deep: true })

export function useAdminSettings() {
  return { settings }
}
