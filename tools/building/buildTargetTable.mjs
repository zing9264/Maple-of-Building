// 產生潛能目標速查表：reports/target-table/<日期>/{table.md,rows.json}
//
//   npm run build:targets
//
// 實際的計算在 tests/generate/targetTable.gen.spec.ts（要用 app 的 TS 核心，所以走 vitest）。
import { spawnSync } from 'node:child_process'
import path from 'node:path'

const vitest = path.resolve('node_modules/vitest/vitest.mjs')
const run = spawnSync(
  process.execPath,
  [vitest, 'run', '--config', 'tests/generate/vitest.config.ts'],
  { stdio: 'inherit' },
)
process.exit(run.status ?? 0)
