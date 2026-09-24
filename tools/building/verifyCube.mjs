// 方塊機率驗證：跑測試、產報告。
//
//   npm run verify:cube
//
// 測試有失敗也照樣產報告（失敗本身就是要記下來的結果），最後用測試的結束碼離開。
// 紀錄與報告在 reports/cube-verification/<日期>/。要重抓官方資料先跑
// node tools/building/fetchTmsCubeOdds.mjs。

import { spawnSync } from 'node:child_process'
import path from 'node:path'

const dir = path.resolve('reports/cube-verification', new Date().toLocaleDateString('sv-SE'))
const env = { ...process.env, CUBE_VERIFY_OUT: dir }
const run = (args) => spawnSync(process.execPath, args, { stdio: 'inherit', env })

const vitest = path.resolve('node_modules/vitest/vitest.mjs')
const test = run([vitest, 'run', '--config', 'tests/verify/cube/vitest.config.ts'])
const report = run(['tools/building/cubeReport.mjs', dir])
process.exit(report.status || test.status || 0)
