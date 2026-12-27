import { createApp } from 'vue'
import { createPinia } from 'pinia'
import router from './router/index'
import App from './App.vue'
import './style.css'
import { i18n } from './i18n'
import { CLIENT_SETTINGS_KEY } from './composables/clientSettingsConstants'

// 初始化主题，避免首次渲染闪烁
try {
  const raw = localStorage.getItem(CLIENT_SETTINGS_KEY)
  const theme = raw ? (JSON.parse(raw).theme ?? 'light') : 'light'
  document.documentElement.setAttribute('data-theme', theme)
} catch { /* ignore */ }

const app = createApp(App)
app.use(createPinia())
app.use(router)
app.use(i18n)
app.mount('#app')
