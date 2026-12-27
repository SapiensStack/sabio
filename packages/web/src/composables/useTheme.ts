/**
 * useTheme
 * 主题管理，委托给 useClientSettings，统一存储在 sabio:client-settings。
 * 保留原有 API（theme / toggle / setTheme）保持向后兼容。
 */

import { computed } from 'vue'
import { useClientSettings, type Theme } from '@/composables/useClientSettings'

export function useTheme() {
  const { settings } = useClientSettings()

  const theme = computed<Theme>(() => settings.value.theme)

  function toggle(): void {
    settings.value = { ...settings.value, theme: settings.value.theme === 'light' ? 'dracula' : 'light' }
  }

  function setTheme(val: Theme): void {
    settings.value = { ...settings.value, theme: val }
  }

  return { theme, toggle, setTheme }
}
