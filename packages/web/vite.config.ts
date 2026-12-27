import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'path'

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: { '@': resolve(__dirname, 'src') },
  },
  server: {
    port: 5173,
    host: '0.0.0.0',
    proxy: {
      '/api': {
        target: 'http://localhost:3100',
        changeOrigin: true,
      },
      '/ws': {
        target: 'ws://localhost:3100',
        ws: true,
        changeOrigin: true,
      },
      '/wfe': {
        target: 'http://localhost:3201',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/wfe/, '/api/workflow'),
      },
    },
  },
})
