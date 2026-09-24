// 玩家自己的價格。沒設定的就用程式預設價（core/scrolls.ts，2026-09-19 拍賣場，不定期更新）。
//
// 行情一天一個樣，所以改價要隨手：製作台對卷軸按右鍵就能改，不用跑去價目表。
// 價格跟著玩家，不分角色、不分快照 —— 同一張卷軸在誰身上都是同一個價。

import { acceptHMRUpdate, defineStore } from 'pinia'
import { ref, watch } from 'vue'
import { defaultPrice, scrollById } from '../core/scrolls'
import { ticketId, type StarTicket } from '../core/starTickets'

const KEY = 'mb2.prices'

function load(): Record<string, number> {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? 'null') as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return Object.fromEntries(
        Object.entries(parsed as Record<string, unknown>).filter(
          ([, value]) => typeof value === 'number' && value >= 0,
        ),
      ) as Record<string, number>
    }
  } catch {
    // 壞掉就當沒改過
  }
  return {}
}

export interface PriceInfo {
  /** 拿來算的價（楓幣）；null＝沒有預設價、玩家也沒填 */
  meso: number | null
  /** 是玩家自己設的 */
  mine: boolean
  /** 程式預設價，給「還原」與提示用 */
  fallback: number | null
}

export const usePriceStore = defineStore('app.prices', () => {
  const overrides = ref<Record<string, number>>(load())
  watch(overrides, (value) => localStorage.setItem(KEY, JSON.stringify(value)), { deep: true })

  /** 楓幣計價的材料（卷軸、星力券）：玩家填了就用他的，沒填用預設 */
  function mesoPrice(id: string, fallback: number | null): PriceInfo {
    const mine = overrides.value[id]
    return mine === undefined
      ? { meso: fallback, mine: false, fallback }
      : { meso: mine, mine: true, fallback }
  }

  function scrollPrice(id: string): PriceInfo {
    const scroll = scrollById(id)
    return mesoPrice(id, scroll ? defaultPrice(scroll) : null)
  }

  /** 星力強化券；預設價是 starTickets.ts 那份 7 日平均 */
  function ticketPrice(ticket: StarTicket): PriceInfo {
    return mesoPrice(ticketId(ticket), ticket.meso)
  }

  /**
   * 一件白板基底的市價（楓幣）。衝星爆裝要賠「N 件一模一樣的裝備」，那 N 件就是照這個算 ——
   * 而且它是整條「自己點」路線裡最大的一筆，沒填就算不出真正的成本。
   * 程式不可能有預設值（每件裝備都不一樣），一律玩家自己填。
   */
  function basePrice(name: string): PriceInfo {
    return mesoPrice(baseId(name), null)
  }

  function setPrice(id: string, meso: number | null): void {
    const next = { ...overrides.value }
    if (meso === null || !Number.isFinite(meso) || meso < 0) delete next[id]
    else next[id] = Math.round(meso)
    overrides.value = next
  }

  // ── 方塊：預設只算顆數（多半是活動送的、有期限、不能存）。打開開關才照商城價折台幣 ──
  const settings = ref<PriceSettings>(loadSettings())
  watch(settings, (value) => localStorage.setItem(SETTINGS_KEY, JSON.stringify(value)), {
    deep: true,
  })

  /** 一顆方塊的商城單價（你填的，沒填用預設）；兩個都沒有＝null。挑最省洗法時一律用這個 */
  function cubeUnit(id: string): number | null {
    const price = settings.value.cubeTwd[id] ?? DEFAULT_CUBE_TWD[id]
    return typeof price === 'number' && price > 0 ? price : null
  }

  /** 算進「花費」的方塊價；開關關著＝null（只列顆數） */
  function cubeTwd(id: string): number | null {
    return settings.value.cubeToTwd ? cubeUnit(id) : null
  }

  function setCubeTwd(id: string, twd: number | null): void {
    const next = { ...settings.value.cubeTwd }
    if (twd === null || !(twd > 0)) delete next[id]
    else next[id] = twd
    settings.value = { ...settings.value, cubeTwd: next }
  }

  function resetAll(): void {
    overrides.value = {}
    settings.value = { ...settings.value, cubeTwd: {} }
  }

  return {
    overrides,
    mesoPrice,
    scrollPrice,
    ticketPrice,
    basePrice,
    setPrice,
    settings,
    cubeUnit,
    cubeTwd,
    setCubeTwd,
    resetAll,
  }
})

/** 基底市價存在同一份 overrides 裡（都是楓幣計價），用這個前綴分開 */
export const baseId = (name: string): string => `base.${name}`

const SETTINGS_KEY = 'mb2.priceSettings'

/**
 * 方塊商城價預設（台幣／顆，玩家提供 2026-09-20）。恢復方塊鎖詞不另外收錢（花的是氣息）。
 *
 * 附加那兩顆是**假日限定大包裝優惠價**（玩家提供的商城活動圖，2026-08-26／27）：
 *   珍貴附加　100 顆 $6,300 再送 10 顆 → 110 顆 $6,300 → 每顆 57.3
 *   恢復附加　 50 顆 $3,375           →            → 每顆 67.5
 * 是優惠價不是平時價，所以偏低；平時買會更貴。覺得不準就在價目表改成你實際買到的。
 */
export const DEFAULT_CUBE_TWD: Record<string, number> = {
  hexa: 54,
  restore: 50,
  combine: 120,
  additional: 57.3,
  restoreAdditional: 67.5,
}

export interface PriceSettings {
  /** 方塊要不要照商城價折台幣算進花費 */
  cubeToTwd: boolean
  /** 方塊 id → 商城單價（台幣）。商城價程式沒有預設，玩家自己填 */
  cubeTwd: Record<string, number>
}

function loadSettings(): PriceSettings {
  try {
    const parsed = JSON.parse(
      localStorage.getItem(SETTINGS_KEY) ?? 'null',
    ) as Partial<PriceSettings> | null
    if (parsed && typeof parsed === 'object') {
      return {
        cubeToTwd: parsed.cubeToTwd === true,
        cubeTwd: parsed.cubeTwd && typeof parsed.cubeTwd === 'object' ? { ...parsed.cubeTwd } : {},
      }
    }
  } catch {
    // 壞掉就用預設
  }
  return { cubeToTwd: false, cubeTwd: {} }
}

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(usePriceStore, import.meta.hot))
}
