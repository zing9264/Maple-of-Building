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

/**
 * 名稱裡的職業字樣。
 *
 * 分兩種來源：直白的（劍士手套、法師帽）與**系列自己的代號** —— 深淵套的五件一組叫
 * 戰士／敦威治／守護者／暗殺者／漫遊者，佩沙里洛叫戰鬥／魔導士（巫師）／獵人／監視兵／船長。
 * 代號不收進來的話，法師點下去還是會看到獵人手套與監視兵手套。
 */
const JOB_WORDS: Record<Exclude<JobCategory, 'beginner'>, readonly string[]> = {
  warrior: ['劍士', '騎士', '戰士', '戰鬥', '煉獄'],
  magician: ['法師', '魔導士', '魔法師', '敦威治', '巫師', '幽靈魔法'],
  bowman: ['弓箭手', '弓手', '射手', '守護者', '獵人'],
  thief: ['盜賊', '小偷', '刺客', '暗殺者', '監視兵'],
  pirate: ['海盜', '船長', '漫遊者'],
}

const ALL_JOB_WORDS = Object.values(JOB_WORDS).flat()

/**
 * 名稱裡的職業字樣**不算數**的部位。
 *
 * 飾品沒有職業限制，名字裡的「守護者」「獵人」只是好聽（守護者天使戒指、深淵獵人戒指、
 * 森之守護者都是全職業通用）。不排除掉的話，加進來的系列代號會把這些飾品誤擋。
 */
const JOB_FREE_PARTS = new Set([
  '戒指',
  '墜飾',
  '耳環',
  '臉飾',
  '眼飾',
  '腰帶',
  '勳章',
  '徽章',
  '胸章',
  '圖騰',
  '寶石',
  '獎牌',
  '口袋道具',
  '機器心臟',
  '靈魂戒指',
  '輔助特殊技能戒指',
])

/**
 * 這件基底是不是給別的職業的。名稱裡沒有職業字樣＝通用。
 *
 * `part` 有給就會先看部位：飾品一律當通用（見 JOB_FREE_PARTS）。
 */
export function isForOtherJob(name: string, job: JobCategory, part?: string): boolean {
  if (part && JOB_FREE_PARTS.has(part)) return false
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
    return !isForOtherJob(base.name, filter.job, base.part)
  }).sort((a, b) => b.level - a.level || a.name.localeCompare(b.name, 'zh-Hant'))
}

// ── 這個基底上不上得了潛能 ──
//
// API 沒有這個欄位：`potential_option_flag` 不是那個意思（實測連有傳說潛能的裝備也回
// "false"），而部位也判斷不了 —— 胸章只有 7% 的基底上得了、寶石只有 6%，其餘 0%。
//
// 所以改用**觀察統計**（爬蟲從一千多位玩家身上看到的）：這個基底看過的每一件都沒有潛能，
// 就當它不能上。完全沒有樣本的才不下結論。

/**
 * 要幾件才敢說「這個底不能上潛能」。
 *
 * 分兩種，因為「看到一件沒潛能」在不同部位的意義差很多：
 *
 *   一般部位（帽子 98.5%、徽章 99.9%…）—— 幾乎每個底都上得了，看到一件沒洗多半只是
 *   **那個人沒去洗**，不是洗不了。所以要 3 件才算數。
 *
 *   潛能是例外的部位（胸章 7.9%、寶石 6.2%）與根本沒有的（圖騰／勳章／口袋 0%）——
 *   看到一件沒潛能就很有意義了，1 件就算數。
 *
 * 3 這個數字是量出來的：拿 1,109 位玩家的觀察資料跑過，3 件能把真正的例外
 * （規範戒指、精靈墜飾、武器泡泡環…）10 件全部抓到，而高比例部位一件都沒誤擋；
 * 降到 2 會誤擋兩件、升到 5 會漏掉武器泡泡 D環／L環。
 *
 * 另外還有一道保險：這件身上**現在就有潛能**的話，layerRules 直接放行、不看統計，
 * 所以真正洗過的裝備永遠不會被擋。
 */
export const POTENTIAL_SAMPLE_MIN = 1
export const POTENTIAL_SAMPLE_STRICT = 3
/** 部位有潛能的比例到這裡就算「潛能是常態」 */
export const PART_POTENTIAL_RATE = 0.8

export type PotentialVerdict = 'yes' | 'no' | 'unknown'

const BY_NAME = new Map(BASES.map((base) => [base.name, base]))

/** 部位 → 觀察總數與其中有潛能的件數（主潛能與附加分開算） */
const PART_TOTALS = (() => {
  const totals = new Map<string, { seen: number; main: number; add: number }>()
  for (const base of BASES) {
    if (base.seenPot === undefined) continue
    const t = totals.get(base.part) ?? { seen: 0, main: 0, add: 0 }
    t.seen += base.seen ?? 0
    t.main += base.seenPot
    t.add += base.seenAdd ?? 0
    totals.set(base.part, t)
  }
  return totals
})()

/** 這個部位有幾成的觀察帶著潛能（沒有樣本＝0） */
export function partPotentialRate(part: string, slot: 'main' | 'additional' = 'main'): number {
  const t = PART_TOTALS.get(part)
  if (!t || !t.seen) return 0
  return (slot === 'main' ? t.main : t.add) / t.seen
}

/**
 * 這個基底上得了潛能嗎。
 *   yes     —— 觀察到有人身上是有潛能的，那就一定上得了
 *   no      —— 樣本夠而且一件都沒有，可以放心擋掉
 *   unknown —— 樣本不足或沒收錄，不下結論
 */
export function potentialVerdict(
  base: Pick<ItemBase, 'part' | 'seen' | 'seenPot' | 'seenAdd'> | undefined,
  slot: 'main' | 'additional' = 'main',
): PotentialVerdict {
  if (!base) return 'unknown'
  const hit = slot === 'main' ? base.seenPot : base.seenAdd
  // 欄位不存在 ≠ 觀察到 0 件有潛能 —— 那是「這份資料還沒統計過潛能」，不能拿來擋
  if (hit === undefined) return 'unknown'
  if (hit > 0) return 'yes'
  const need =
    partPotentialRate(base.part, slot) >= PART_POTENTIAL_RATE
      ? POTENTIAL_SAMPLE_STRICT
      : POTENTIAL_SAMPLE_MIN
  return (base.seen ?? 0) >= need ? 'no' : 'unknown'
}

export const canTakePotential = (
  name: string,
  slot: 'main' | 'additional' = 'main',
): PotentialVerdict => potentialVerdict(BY_NAME.get(name), slot)

// ── 這個基底衝不衝得了星 ──
//
// 跟潛能同一個問題（API 沒有欄位、部位判斷不了），但**證據的品質不一樣，所以規則不一樣**：
//
//   潛能：部位比例分得很開（帽子 98.5% vs 胸章 7.9%），所以部位先驗有用，
//         一般部位看到 3 件沒潛能就夠了。
//   星力：部位比例是連續的一片（戒指 58.6%、如意寶珠 13.1%、小太刀 21.3%…），
//         先驗沒有鑑別力。而且**衝得了星的裝備常常就是 0★**（沒人會去衝低階裝），
//         所以單一樣本的證據比潛能弱得多。
//
// 結論：星力不套部位先驗，一律要 10 件。實測這樣擋掉 30 件，每一件樣本都很充足
// （覺醒戒指 278 件全 0★、規範戒指 495 件全 0★、精靈墜飾 163 件…），沒有模糊地帶。

/** 要幾件才敢說「這個底衝不了星」。星力的單一樣本比潛能弱，所以要求高得多 */
export const STAR_SAMPLE_MIN = 10

/**
 * 這個基底衝得了星嗎。判準與 potentialVerdict 相同，只是門檻不一樣。
 */
export function starVerdict(
  base: Pick<ItemBase, 'seen' | 'seenStar'> | undefined,
): PotentialVerdict {
  if (!base) return 'unknown'
  // 欄位不存在 ≠ 觀察到 0 件衝過星 —— 那是「這份資料還沒統計過星力」
  if (base.seenStar === undefined) return 'unknown'
  if (base.seenStar > 0) return 'yes'
  return (base.seen ?? 0) >= STAR_SAMPLE_MIN ? 'no' : 'unknown'
}

export const canTakeStar = (name: string): PotentialVerdict => starVerdict(BY_NAME.get(name))
