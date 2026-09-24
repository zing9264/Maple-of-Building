// 產生器專用設定（npm run build:targets）。不併進 npm test：它的工作是寫檔，不是驗證。
import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  root: fileURLToPath(new URL('../..', import.meta.url)),
  resolve: { alias: { '@': fileURLToPath(new URL('../../src', import.meta.url)) } },
  test: { environment: 'node', include: ['tests/generate/**/*.gen.spec.ts'], testTimeout: 300000 },
})
