// 基底庫：六百多件裝備模板。物品欄的「基底」分頁從這裡挑，挑了就送到製作台從零開始做。
//
// 六百件不能整片攤開，所以一律先過濾：部位（跟著玩家選的格子走）× 職業 × 等級。
// 基底資料本身沒有職業欄位，但名稱裡有（神祕冥界幽靈**魔導士**手套、永恆**法師**手套）；
// 名稱裡沒有任何職業字樣的就是全職業通用。

import type { JobCategory } from '@/building/core/starforce'
import rawBases from '@/building/data/itemBases.json'
import type { EquipmentItem } from '@/building/services/nexonApi'
import type { ItemBase } from './recipe'
import { fitsSlot } from './slots'

export const BASES: readonly ItemBase[] = rawBases as unknown as ItemBase[]

const JOB_WORDS: Record<Exclude<JobCategory, 'beginner'>, readonly string[]> = {
  warrior: ['劍士', '騎士', '戰士', '戰鬥'],
  magician: ['法師', '魔導士', '魔法師'],
  bowman: ['弓箭手', '弓手', '射手'],
  thief: ['盜賊', '小偷', '刺客'],
  pirate: ['海盜', '船長'],
}

const ALL_JOB_WORDS = Object.values(JOB_WORDS).flat()

/** 這件基底是不是給別的職業的。名稱裡沒有職業字樣＝通用 */
export function isForOtherJob(name: string, job: JobCategory): boolean {
  const mine = job === 'beginner' ? [] : JOB_WORDS[job]
  if (mine.some((word) => name.includes(word))) return false
  return ALL_JOB_WORDS.some((word) => name.includes(word))
}

export interface BaseFilter {
  slot: string
  job: JobCategory
  /** 只列這個等級以上的。玩家幾乎不會想做一件比現在還低等的 */
  minLevel: number
  /** 武器與副武器：限定同一種（長杖就只列長杖），不然會列出幾十種別職業的武器 */
  samePart?: string
  search?: string
}

export function basesFor(filter: BaseFilter): ItemBase[] {
  const needle = filter.search?.trim() ?? ''
  return BASES.filter((base) => {
    const probe = { item_equipment_part: base.part } as EquipmentItem
    if (!fitsSlot(probe, filter.slot)) return false
    if (filter.samePart && base.part !== filter.samePart) return false
    if (needle) return base.name.includes(needle)
    if (base.level < filter.minLevel) return false
    return !isForOtherJob(base.name, filter.job)
  }).sort((a, b) => b.level - a.level || a.name.localeCompare(b.name, 'zh-Hant'))
}
