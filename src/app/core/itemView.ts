// 道具在畫面上要顯示的東西：階級顏色、哪幾條詞是有用的、總數值摘要。純函式。

import { parseOption, type StatKey } from '@/building/core/optionParser'
import type { StatSlots } from '@/building/core/powerDelta'
import type { EquipmentItem, ItemOption } from '@/building/services/nexonApi'
import { subcategoryOf } from '@/building/data/partSubcategory'
import {
  POTENTIAL_RANKS,
  potentialLines,
  type PotentialRank,
  type PotentialSlot,
} from '@/building/data/potentials'

export type RankKey = 'legendary' | 'unique' | 'epic' | 'rare'

/**
 * API 的階級字串 → 內部 key。
 * 顏色綁這個英文 key（CSS 的 --rank-*），不綁中文 —— 中文是文案，會改。
 */
const RANK_BY_TEXT: Record<string, RankKey> = {
  傳說: 'legendary',
  罕見: 'unique',
  稀有: 'epic',
  特殊: 'rare',
}

export const RANK_LABEL: Record<RankKey, string> = {
  legendary: '傳說',
  unique: '罕見',
  epic: '稀有',
  rare: '特殊',
}

export function rankOf(grade: string | null | undefined): RankKey | null {
  return RANK_BY_TEXT[String(grade ?? '').trim()] ?? null
}

/** 這條詞對這個職業的戰鬥力有沒有用 */
export function isUsefulLine(line: string, slots: StatSlots): boolean {
  const option = parseOption(line)
  if (!option?.recognized) return false
  const useful: StatKey[] = [
    slots.main,
    slots.sub,
    slots.attack,
    'allStat',
    'bossDamage',
    'damage',
    'critDamage',
  ]
  return useful.includes(option.stat)
}

export interface LineMark {
  text: string
  useful: boolean
  /** 這一條詞自己的階級（傳說裝的三條不見得都是傳說階）；查不到就是整件的 */
  rank: RankKey | null
  /** 查不到、用整件的階級代替 —— 偵錯頁列出來 */
  guessed: boolean
}

/**
 * 反查一條詞的階級：先看整件那一階的詞庫有沒有這條，沒有再看低一階。
 * 比對用完整字串（「INT +13%」），所以 % 與固定值不會互撞。
 */
export function lineRank(
  text: string,
  item: EquipmentItem,
  slot: PotentialSlot,
  itemRank: RankKey | null,
): { rank: RankKey | null; guessed: boolean } {
  const subcategory = subcategoryOf(item.item_equipment_part, item.item_name)
  const level =
    Number((item.item_base_option as { base_equipment_level?: number })?.base_equipment_level) || 0
  if (!subcategory || !itemRank || !level) return { rank: itemRank, guessed: true }
  const index = POTENTIAL_RANKS.indexOf(itemRank as PotentialRank)
  for (const rank of [POTENTIAL_RANKS[index], POTENTIAL_RANKS[index - 1]]) {
    if (!rank) continue
    if (potentialLines(subcategory, level, rank, slot).some((line) => line.text === text)) {
      return { rank: rank as RankKey, guessed: false }
    }
  }
  return { rank: itemRank, guessed: true }
}

export interface ItemMarks {
  rank: RankKey | null
  lines: LineMark[]
}

const lines = (values: Array<string | null>): string[] =>
  values.filter((value): value is string => Boolean(value))

/**
 * 格子右上那兩排磁條要的資料：上排潛能、下排附加，每排最多三段。
 * 實心＝對戰鬥力有用的詞，空心＝雜項。
 *
 * 每一段是**那一條詞自己的階級**：傳說裝的三條可以是「罕見・傳說・傳說」，
 * 洗方塊在賭的就是這個。查不到的那段用整件的階級（guessed）。
 */
export function potentialMarks(item: EquipmentItem, slots: StatSlots): ItemMarks {
  const rank = rankOf(item.potential_option_grade)
  return {
    rank,
    lines: lines([item.potential_option_1, item.potential_option_2, item.potential_option_3]).map(
      (text) => ({
        text,
        useful: isUsefulLine(text, slots),
        ...lineRank(text, item, 'main', rank),
      }),
    ),
  }
}

export function additionalMarks(item: EquipmentItem, slots: StatSlots): ItemMarks {
  const rank = rankOf(item.additional_potential_option_grade)
  return {
    rank,
    lines: lines([
      item.additional_potential_option_1,
      item.additional_potential_option_2,
      item.additional_potential_option_3,
    ]).map((text) => ({
      text,
      useful: isUsefulLine(text, slots),
      ...lineRank(text, item, 'additional', rank),
    })),
  }
}

const SUMMARY_KEYS: ReadonlyArray<[keyof ItemOption, string, string]> = [
  ['str', 'STR', ''],
  ['dex', 'DEX', ''],
  ['int', 'INT', ''],
  ['luk', 'LUK', ''],
  ['attack_power', '攻擊力', ''],
  ['magic_power', '魔法攻擊力', ''],
  ['all_stat', '全屬性', '%'],
  ['boss_damage', 'BOSS 傷害', '%'],
  ['damage', '傷害', '%'],
  ['ignore_monster_armor', '無視防禦', '%'],
]

/** 懸停卡第一行：這件的總數值（四層加起來，API 已經算好了） */
export function totalSummary(item: EquipmentItem): string[] {
  const total = item.item_total_option ?? {}
  return SUMMARY_KEYS.flatMap(([key, label, suffix]) => {
    const value = Number(total[key] ?? 0)
    return value ? [`${label} +${value}${suffix}`] : []
  })
}

/** 戰鬥力照遊戲的寫法斷成億／萬：3億3687萬1234 */
export function formatPower(value: number): string {
  if (!Number.isFinite(value) || value === 0) return '—'
  const sign = value < 0 ? '−' : ''
  const n = Math.abs(Math.round(value))
  const yi = Math.floor(n / 100000000)
  const wan = Math.floor((n % 100000000) / 10000)
  const rest = n % 10000
  if (yi) return `${sign}${yi}億${wan}萬${rest}`
  if (wan) return `${sign}${wan}萬${rest}`
  return `${sign}${rest}`
}

export function formatPercent(ratio: number, digits = 2): string {
  if (!Number.isFinite(ratio)) return '—'
  const text = (Math.abs(ratio) * 100).toFixed(digits)
  return `${ratio < 0 ? '−' : '+'}${text}%`
}

export const group = (value: number): string =>
  value.toLocaleString('en-US', { maximumFractionDigits: 2 })
