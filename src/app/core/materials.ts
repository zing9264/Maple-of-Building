// 製作台「材料」區要列的東西：潛能詞條與星火種類，依這件裝備、這個職業過濾好。純函式。
//
// 原則是**減少選擇**：一個部位的潛能池有六七十條，玩家要的就那四五條。所以預設只列
// 對戰鬥力有用的，分兩排（目前階級、低一階）—— 傳說裝的三條可以是傳說階或罕見階，
// 這也是為什麼裝備上會出現「黃綠綠」。其餘的收起來。
//
// 這個部位洗不出來的熱門詞條（手套沒有魔攻%、BOSS）**灰掉而不是隱藏** ——
// 玩家會問「為什麼沒有魔攻」，看得到但點不下去，答案自己就出來了。

import {
  supportsFlameType,
  flameValue,
  type FlameGrade,
  type FlameType,
} from '@/building/core/flame'
import { parseOption, type StatKey } from '@/building/core/optionParser'
import type { StatSlots } from '@/building/core/powerDelta'
import { isWeaponPart } from '@/building/data/equipSlots'
import { subcategoryOf } from '@/building/data/partSubcategory'
import {
  POTENTIAL_RANKS,
  potentialLines,
  type PotentialRank,
  type PotentialSlot,
} from '@/building/data/potentials'
import { isUsefulLine } from './itemView'
import type { Recipe } from './recipe'

export function lowerRank(rank: PotentialRank): PotentialRank | null {
  const index = POTENTIAL_RANKS.indexOf(rank)
  return index > 0 ? POTENTIAL_RANKS[index - 1] : null
}

export interface LineRow {
  rank: PotentialRank
  /** 對戰鬥力有用的，預設就列出來 */
  useful: string[]
  /** 其餘的，收起來 */
  others: string[]
}

export interface LinePool {
  rows: LineRow[]
  /** 玩家常找、但這個部位洗不出來的 */
  unavailable: string[]
}

/** 玩家常找的詞條種類；用來找出「這個部位洗不出來」的那幾個 */
function wantedStats(slots: StatSlots): Array<[StatKey, string]> {
  return [
    [slots.attack, slots.attack === 'magicPower' ? '魔法攻擊力 %' : '攻擊力 %'],
    ['bossDamage', 'BOSS 傷害'],
    ['ignoreDefense', '無視防禦'],
    ['critDamage', '爆擊傷害'],
    ['damage', '傷害 %'],
  ]
}

/**
 * 推薦那兩排只放**百分比**的有用詞條。
 *
 * 「INT +32」這種固定值對戰鬥力確實有用，但沒有人以它為目標在洗 —— 同一階的 INT +10%
 * 是它的好幾倍。放進推薦只會把那兩排撐長，違背「減少選擇」；它還是找得到，在「其餘」裡。
 */
function isRecommended(text: string, slots: StatSlots): boolean {
  return isUsefulLine(text, slots) && parseOption(text)?.kind === 'percent'
}

export function linePool(
  recipe: Pick<Recipe, 'name' | 'part' | 'level'>,
  rank: PotentialRank | null,
  slot: PotentialSlot,
  slots: StatSlots,
): LinePool {
  const subcategory = subcategoryOf(recipe.part, recipe.name)
  if (!subcategory || !rank) return { rows: [], unavailable: [] }

  const ranks = [rank, lowerRank(rank)].filter((r): r is PotentialRank => r !== null)
  const rows = ranks.map((r) => {
    const texts = potentialLines(subcategory, recipe.level, r, slot).map((line) => line.text)
    return {
      rank: r,
      useful: texts.filter((text) => isRecommended(text, slots)),
      others: texts.filter((text) => !isRecommended(text, slots)),
    }
  })

  // 百分比的那種才算（手套附加潛能有魔攻固定值，但沒有魔攻% —— 玩家問的是後者）
  const present = new Set<StatKey>()
  for (const row of rows) {
    for (const text of [...row.useful, ...row.others]) {
      const option = parseOption(text)
      if (option?.recognized && option.kind === 'percent') present.add(option.stat)
    }
  }
  const unavailable = wantedStats(slots)
    .filter(([stat]) => !present.has(stat))
    .map(([, label]) => label)

  return { rows, unavailable }
}

/** 這條詞在目前的階級下還合不合法（換了階級之後要把不合法的清掉） */
export function validLines(pool: LinePool, lines: readonly string[]): string[] {
  const allowed = new Set(pool.rows.flatMap((row) => [...row.useful, ...row.others]))
  return lines.filter((text) => allowed.has(text))
}

// ── 星火 ──

export interface FlameChoice {
  type: FlameType
  label: string
  /** 目前選的階級下會是多少，已帶單位 */
  value: string
  /** 不能選的理由；空字串＝可以選 */
  blocked: string
}

/** 星火的百分比種類。其餘都是固定值 —— 畫面上一定要分得出來（「全屬性 +4」到底是 4 還是 4%） */
const PERCENT_FLAMES: ReadonlySet<FlameType> = new Set(['allStat', 'damage', 'bossDamage'])

export function flameText(type: FlameType, value: number): string {
  return `+${value}${PERCENT_FLAMES.has(type) ? '%' : ''}`
}

const STAT_LABEL: Record<string, string> = { str: 'STR', dex: 'DEX', int: 'INT', luk: 'LUK' }

export function flameChoices(
  recipe: Pick<Recipe, 'part' | 'level' | 'base' | 'flame'>,
  grade: FlameGrade,
  slots: StatSlots,
): FlameChoice[] {
  const ctx = {
    reqLevel: recipe.level,
    isWeapon: isWeaponPart(recipe.part),
    bossReward: recipe.flame.bossReward,
    baseAttackPower: recipe.base.attackPower ?? 0,
    baseMagicPower: recipe.base.magicPower ?? 0,
  }
  const main = slots.main
  const sub = slots.sub
  const others = (['str', 'dex', 'int', 'luk'] as const).filter((s) => s !== main && s !== sub)
  const double = (a: string, b: string): FlameType =>
    (['str', 'dex', 'int', 'luk'].indexOf(a) < ['str', 'dex', 'int', 'luk'].indexOf(b)
      ? `${a}_${b}`
      : `${b}_${a}`) as FlameType

  const useful: Array<[FlameType, string]> = [
    [main as FlameType, STAT_LABEL[main]],
    [double(main, sub), `${STAT_LABEL[main]} ＆ ${STAT_LABEL[sub]}`],
    ...others.map((o): [FlameType, string] => [
      double(main, o),
      `${STAT_LABEL[main]} ＆ ${STAT_LABEL[o]}`,
    ]),
    ['allStat', '全屬性'],
    [slots.attack as FlameType, slots.attack === 'magicPower' ? '魔法攻擊力' : '攻擊力'],
    [sub as FlameType, STAT_LABEL[sub]],
    ['bossDamage', 'BOSS 傷害'],
    ['damage', '傷害'],
  ]

  const choices: FlameChoice[] = useful.map(([type, label]) => {
    const supported = supportsFlameType(type, ctx)
    return {
      type,
      label,
      value: supported ? flameText(type, flameValue(type, grade, ctx)) : '',
      blocked: supported ? '' : ctx.isWeapon ? '這件洗不出來' : '武器專用',
    }
  })

  // 對戰鬥力沒用的廢屬：列出來但點不下去，玩家才知道不是漏了
  const useless: Array<[FlameType, string, string]> = [
    ...others.map((o): [FlameType, string, string] => [
      o as FlameType,
      STAT_LABEL[o],
      '對這個職業無用',
    ]),
    ['maxHp', 'MaxHP／MaxMP', '不進戰鬥力'],
    ['speed', '移動速度／跳躍', '不進戰鬥力'],
  ]
  for (const [type, label, reason] of useless) {
    choices.push({ type, label, value: '', blocked: reason })
  }
  return choices
}
