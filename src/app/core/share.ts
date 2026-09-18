// 匯出／匯入：把角色存成檔案，傳給朋友或搬到另一台電腦。
//
// 平常不用手動存 —— 每次改動都會自動存檔。這裡是給「分享」與「回報問題」用的。
//
// 最重要的一條：**匯出檔裡不能有 API Key**。Key 是每個人自己申請的，
// 而舊版的匯出是把 localStorage 整包倒出來，Key 就在裡面（實際寄出去過三次）。
// 所以這裡不走「整包倒出來再剔除」，而是**只拿角色資料**：Key 存在另一個
// localStorage 鍵，根本不在角色紀錄裡，想帶也帶不了。匯入時同樣只收角色，
// 檔案裡就算被人塞了別的鍵也不會寫進去。

import type { CharacterRecord } from '../stores/game'

export const SHARE_FORMAT = 'maplebuilding-characters'
export const SHARE_VERSION = 1

export interface ShareFile {
  format: typeof SHARE_FORMAT
  version: number
  /** 匯出時的程式版本，回報問題時用得到 */
  app: string
  exportedAt: string
  characters: CharacterRecord[]
  /**
   * 偵錯資料才有：最近一次同步的 API 原始回應（端點 → JSON）與當下的對帳結果。
   * 匯入時不讀，純粹給看的人查。
   */
  debug?: {
    character: string
    responses: Record<string, unknown>
    checks: unknown
  }
}

export function buildShare(
  characters: readonly CharacterRecord[],
  app: string,
  debug?: ShareFile['debug'],
  now = new Date(),
): ShareFile {
  return {
    format: SHARE_FORMAT,
    version: SHARE_VERSION,
    app,
    exportedAt: now.toISOString(),
    // 深拷貝：匯出的是一份快照，之後畫面上再怎麼改都不會回頭動到它
    characters: JSON.parse(JSON.stringify(characters)) as CharacterRecord[],
    ...(debug ? { debug } : {}),
  }
}

export type ParseResult = { ok: true; file: ShareFile } | { ok: false; reason: string }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 一筆角色紀錄至少要有這些，才算得出東西 */
function looksLikeCharacter(value: unknown): value is CharacterRecord {
  if (!isRecord(value)) return false
  return (
    typeof value.name === 'string' &&
    value.name.trim() !== '' &&
    isRecord(value.sources) &&
    Array.isArray(value.items) &&
    isRecord(value.worn) &&
    isRecord(value.sets)
  )
}

export function parseShare(text: string): ParseResult {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return { ok: false, reason: '這不是 JSON 檔。' }
  }
  if (!isRecord(data) || data.format !== SHARE_FORMAT) {
    return { ok: false, reason: '這不是 Maple of Building 匯出的角色檔。' }
  }
  if (Number(data.version) > SHARE_VERSION) {
    return { ok: false, reason: '這個檔案是比較新的版本匯出的，請先更新程式。' }
  }
  const characters = Array.isArray(data.characters)
    ? data.characters.filter(looksLikeCharacter)
    : []
  if (!characters.length) return { ok: false, reason: '檔案裡沒有可以匯入的角色。' }
  return { ok: true, file: { ...(data as unknown as ShareFile), characters } }
}

/** 檔名：MapleOfBuilding-角色名-20260918-0412.json */
export function shareFileName(label: string, now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`
  const safe = label.replace(/[\\/:*?"<>|]/g, '_')
  return `MapleOfBuilding-${safe}-${stamp}.json`
}
