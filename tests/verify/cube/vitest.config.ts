// 方塊機率驗證專用設定（npm run verify:cube）。不併進 npm test：驗的是外部資料，
// app 的資料源還沒換成台服官方之前，這一組預期會有失敗項。
import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vitest/config'

const root = fileURLToPath(new URL('../../..', import.meta.url))
const outDir =
  process.env.CUBE_VERIFY_OUT ??
  `reports/cube-verification/${new Date().toLocaleDateString('sv-SE')}`

export default defineConfig({
  root,
  resolve: { alias: { '@': fileURLToPath(new URL('../../../src', import.meta.url)) } },
  test: {
    environment: 'node',
    include: ['tests/verify/cube/**/*.verify.spec.ts'],
    testTimeout: 120000,
    reporters: ['default', 'json'],
    outputFile: { json: `${outDir}/vitest.json` },
  },
})
