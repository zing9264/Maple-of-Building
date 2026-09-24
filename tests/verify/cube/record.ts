// 測試紀錄：每一項檢查（不論過或不過）都記一筆，跑完寫成 JSON，報告從這裡產生。
//
// 為什麼不只看 vitest 的通過／失敗：失敗訊息只有「差多少」，報告要的是每個部位、每顆方塊、
// 每條詞「官方幾 %、app 幾 %」—— 通過的也要留，之後改資料才能對照前後。

import fs from 'node:fs'
import path from 'node:path'

export type Status = 'pass' | 'fail' | 'skip'

export interface Record {
  part: string
  sub: string
  cube: string
  tier: string
  check: string
  status: Status
  summary: string
  detail?: unknown
}

const records: Record[] = []

export function record(entry: Record): Record {
  records.push(entry)
  return entry
}

/** 紀錄目錄：CUBE_VERIFY_OUT 指定，否則 reports/cube-verification/<今天> */
export function outDir(): string {
  const dir =
    process.env.CUBE_VERIFY_OUT ??
    path.resolve('reports/cube-verification', new Date().toLocaleDateString('sv-SE'))
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

/**
 * 寫出這個測試檔的紀錄。每個 spec 檔在 vitest 裡是獨立的模組實體（records 不共用），
 * 所以一檔一份 `records.<suite>.json`，由 cubeReport.mjs 合併成 records.json。
 * 兩個檔同時寫同一份會互相蓋掉。
 */
export function flush(meta: unknown, suite: string): string {
  const file = path.join(outDir(), `records.${suite}.json`)
  fs.writeFileSync(file, JSON.stringify({ suite, meta, records }, null, 1) + '\n')
  return file
}
