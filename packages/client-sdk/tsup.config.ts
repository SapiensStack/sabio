import { defineConfig } from 'tsup'

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    'attachments/browser': 'src/attachments.browser.ts',
    'attachments/node': 'src/attachments.node.ts',
  },
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  // 客户端 SDK 所有导出都应保留，关闭 treeshake 避免类型被误删
  treeshake: false,
})
