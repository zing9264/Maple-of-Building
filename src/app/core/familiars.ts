// 萌獸：跟裝備一樣是道具，放進格子裡 —— 一格召喚中、三格羈絆（VIP 羈絆格有開才多一格）。
//
// 以前萌獸是「角色層級的加成」，換一隻會直接改掉基準，看不到差多少。
// 現在跟裝備走同一條路：身上那一欄是同步來的事實（鎖住），SET1~3 各自可以換，
// 比對表自然就顯示差異。
//
// 同步來的萌獸不另外存 —— 每次都從快照裡的 API 原始資料推出來，
// 所以匯入規則改了（例如開始認得羈絆萌獸）不用重新同步。玩家自己做的才存。

import { toLines } from '@/building/core/familiarImport'
import { familiarEffect, familiarLineText } from '@/building/data/familiarLines'
import { summarize, type Familiar, type FamiliarLine } from '@/building/stores/familiar'
import type { FamiliarData } from '@/building/services/nexonApi'
import type { SlotMap } from './inventory'
import type { FamiliarSummary } from './model'

export interface FamiliarItem {
  id: string
  /** 同步來的：唯讀。要試別的詞條就複製一份 */
  locked: boolean
  name: string
  /** API 的羈絆分類（爆擊機率、BOSS怪物傷害…），只用來認 */
  category?: string
  lines: FamiliarLine[]
  /** 市場看到的價格（跟裝備的市價同一個格式：楓幣以「億」計，現金以「元」計） */
  price?: { amount: number; unit: 'meso' | 'cash' }
}

export const FAM_SUMMON = 'summon'
export const FAM_BOND_VIP = 'bondVip'
/** 一般的三格羈絆 */
export const FAM_BONDS = ['bond1', 'bond2', 'bond3'] as const

export const FAM_SLOT_LABEL: Record<string, string> = {
  summon: '萌獸',
  bond1: '羈絆 1',
  bond2: '羈絆 2',
  bond3: '羈絆 3',
  bondVip: 'VIP 羈絆',
}

export const isFamSlot = (slot: string): boolean => slot in FAM_SLOT_LABEL

const syncedId = (name: string): string => `fam:${name}`

/** API 的 slot_id（"1"／"2"／"3"／"vip"）→ 我們的格子 */
function bondSlot(slotId: string): string | null {
  if (slotId === 'vip') return FAM_BOND_VIP
  const index = Number(slotId)
  return index >= 1 && index <= FAM_BONDS.length ? FAM_BONDS[index - 1] : null
}

export interface SyncedFamiliars {
  items: FamiliarItem[]
  /** 身上那一組：格子 → 萌獸 id */
  worn: SlotMap
  /** VIP 羈絆格有沒有開 */
  vipOpen: boolean
}

/** 從 API 的原始資料推出萌獸道具與身上那一組 */
export function syncedFamiliars(data: FamiliarData | undefined): SyncedFamiliars {
  const linkSlots = data?.linkSlots ?? []
  const items: FamiliarItem[] = []
  const worn: SlotMap = {}
  const seen = new Set<string>()

  for (const entry of data?.entries ?? []) {
    const name = String(entry.familiar_name ?? '').trim()
    if (!name || seen.has(name)) continue
    seen.add(name)
    const id = syncedId(name)
    items.push({
      id,
      locked: true,
      name,
      category: entry.familiar_grade ?? undefined,
      lines: toLines(entry),
    })

    if (entry.summoned_flag === 'true') {
      if (!worn[FAM_SUMMON]) worn[FAM_SUMMON] = id
      continue
    }
    const slot = bondSlot(entry.slot_id)
    // 羈絆格有期限：格子過期了，萌獸還掛在上面也不生效
    const open = linkSlots.find((item) => item.slot_id === entry.slot_id)?.active_flag === 'true'
    if (slot && open && !worn[slot]) worn[slot] = id
  }

  const vipOpen = linkSlots.some((slot) => slot.slot_id === 'vip' && slot.active_flag === 'true')
  return { items, worn, vipOpen }
}

/** 一組格子裡的萌獸合起來給多少 */
export function familiarSummary(map: SlotMap, items: readonly FamiliarItem[]): FamiliarSummary {
  const byId = new Map(items.map((item) => [item.id, item]))
  const active = Object.values(map)
    .map((id) => byId.get(id))
    .filter((item): item is FamiliarItem => Boolean(item))
  // summarize 只讀 lines
  const totals = summarize(active as unknown as Familiar[])
  return {
    magicPowerPercent: totals.magicPowerPercent,
    attackPowerPercent: totals.attackPowerPercent,
    finalDamageTotal: totals.finalDamageTotal,
    finalDamageSources: totals.finalDamageSources,
    statPercent: {
      str: totals.statPercent.str + totals.allStatPercent,
      dex: totals.statPercent.dex + totals.allStatPercent,
      int: totals.statPercent.int + totals.allStatPercent,
      luk: totals.statPercent.luk + totals.allStatPercent,
    },
  }
}

/** 三條詞條給人看的文字；useful 是「會進面板」的那幾條 */
export function familiarLineTexts(item: FamiliarItem): { text: string; useful: boolean }[] {
  return item.lines
    .filter((line) => line.name)
    .map((line) => ({
      text: familiarLineText(line.name, line.value),
      useful: familiarEffect(line.name, line.value) !== null,
    }))
}

let copyCounter = 0

export function duplicateFamiliar(item: FamiliarItem, now = Date.now()): FamiliarItem {
  copyCounter += 1
  return {
    id: `famx:${now.toString(36)}${copyCounter.toString(36)}`,
    locked: false,
    name: `${item.name}（改）`,
    category: item.category,
    lines: item.lines.map((line) => ({ ...line })),
  }
}

export function blankFamiliar(now = Date.now()): FamiliarItem {
  copyCounter += 1
  return {
    id: `famx:${now.toString(36)}${copyCounter.toString(36)}`,
    locked: false,
    name: '自己做的萌獸',
    lines: [
      { name: '', value: 0 },
      { name: '', value: 0 },
      { name: '', value: 0 },
    ],
  }
}
