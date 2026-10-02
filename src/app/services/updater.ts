// 可攜版的自動更新與「接手舊版存檔」。實際的下載、驗簽章、換檔都在 Rust 那邊
// （src-tauri/src/update.rs）—— 這裡只是前端的呼叫介面。
//
// 網頁版（開發時的 localhost）沒有 exe 可以換，所有函式都會回 null／丟出說明。

import { invoke } from '@tauri-apps/api/core'
import { isTauri } from '@/services/tauri'
import { applySnapshot, parseSnapshot, pickDataDir } from '@/building/services/dataFile'

export interface UpdateInfo {
  current: string
  latest: string
  /** 最新版比現在這版新 */
  newer: boolean
  /** Release 的說明文字 */
  notes: string
  published_at: string
  /** Release 頁；不能自動更新時給人手動下載 */
  page_url: string
  /** 這一版有沒有附自動更新用的 exe 與簽章 */
  has_asset: boolean
  /** exe 所在的資料夾寫不寫得進去；寫不進去就換不了檔 */
  writable: boolean
}

export const canSelfUpdate = (): boolean => isTauri()

/** 查最新版；網頁版回 null */
export async function checkUpdate(): Promise<UpdateInfo | null> {
  if (!isTauri()) return null
  return invoke<UpdateInfo>('check_update')
}

/** 下載、驗簽章、換掉 exe。成功回傳新版號，之後要 restartApp() 才會跑新版 */
export async function applyUpdate(): Promise<string> {
  return invoke<string>('apply_update')
}

export async function restartApp(): Promise<void> {
  await invoke('restart_app')
}

/**
 * 從另一個資料夾接手存檔（以前每次更新都解壓到新資料夾，舊存檔留在舊的那邊）。
 *
 * 會**整份取代**現在的資料，所以呼叫前要先問過玩家。回傳 null＝玩家取消選資料夾。
 * 寫檔走跟平常一樣的路（先寫暫存檔再改名），寫完才回傳，呼叫端接著重新載入頁面即可。
 */
export async function importSaveFromFolder(): Promise<{ keys: number; savedAt: string } | null> {
  const dir = await pickDataDir()
  if (!dir) return null
  const text = await invoke<string>('read_save_from', { path: dir })
  const snapshot = parseSnapshot(text)
  if (!snapshot)
    throw new Error('那個資料夾裡的 mapledata.json 讀不懂（可能是更新的版本存的，或檔案壞了）。')
  applySnapshot(localStorage, snapshot)
  // 不等背景的延遲寫檔：等一下就要重新載入，沒寫完就會掉
  await invoke('write_data_file', { contents: JSON.stringify(snapshot, null, 2) })
  return { keys: Object.keys(snapshot.keys).length, savedAt: snapshot.savedAt }
}
