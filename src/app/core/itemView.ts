// 道具在畫面上要顯示的東西：階級顏色、哪幾條詞是有用的、總數值摘要。純函式。

import { parseOption, type StatKey } from '@/building/core/optionParser'
import type { StatSlots } from '@/building/core/powerDelta'
import type { EquipmentItem, ItemOption } from '@/building/services/nexonApi'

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
 * 目前三段用的是**整件**的階級。傳說裝的三條不見得都是傳說階（會出現低一階的），
 * 那要靠「詞條文字 → 階級」的反查，還沒做 —— 做好之後只要改這裡。
 */
export function potentialMarks(item: EquipmentItem, slots: StatSlots): ItemMarks {
  return {
    rank: rankOf(item.potential_option_grade),
    lines: lines([item.potential_option_1, item.potential_option_2, item.potential_option_3]).map(
      (text) => ({ text, useful: isUsefulLine(text, slots) }),
    ),
  }
}

export function additionalMarks(item: EquipmentItem, slots: StatSlots): ItemMarks {
  return {
    rank: rankOf(item.additional_potential_option_grade),
    lines: lines([
      item.additional_potential_option_1,
      item.additional_potential_option_2,
      item.additional_potential_option_3,
    ]).map((text) => ({ text, useful: isUsefulLine(text, slots) })),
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
