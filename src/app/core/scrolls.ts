// 卷軸資料庫：製作台的卷軸層用這份挑卷軸、算這層加了什麼、算花了多少。純資料＋純函式。
//
// 資料來源是 2026-09-19 拍賣場的道具說明與價格（玩家截圖，見需求文件〈卷軸資料庫〉）。
// 價格**不會定期更新** —— 行情一天一個樣，所以預設價只是起點，玩家在製作台對卷軸按右鍵
// 就能改成自己的價（見 stores/prices.ts）。
//
// 不收的：主屬性卷軸、手套卷軸 —— 現在都很便宜，成本當 0，照舊讓玩家在「這層總共加了」手填。

import type { NumericOption } from '@/building/core/starforce'
import { isWeaponPart, SECONDARY_PARTS } from '@/building/data/equipSlots'

export type ScrollTarget = 'armor' | 'accessory' | 'weapon1h' | 'weapon2h' | 'pet'
export type ScrollKind = 'magic' | 'attack'
export type RollTable = 'fortune' | 'savior' | 'star'

export const TARGET_LABEL: Record<ScrollTarget, string> = {
  armor: '防具',
  accessory: '飾品',
  weapon1h: '單手武器',
  weapon2h: '雙手武器',
  pet: '寵物裝備',
}

const KIND_LABEL: Record<ScrollKind, string> = { magic: '魔力', attack: '攻擊力' }

export interface ScrollDef {
  id: string
  name: string
  target: ScrollTarget
  kind: ScrollKind
  /** 成功率；只有正義是 0.6 */
  rate: number
  /** 固定加的攻擊力／魔攻（有 roll 或 tiers 的，這格是 0） */
  attack: number
  /** STR/DEX/INT/LUK 各加多少（「全屬性 +11」也是這個 —— 卷軸的全屬性是固定值，不是 %） */
  stat: number
  defense: number
  /** 命運／救世／星彩：隨機值。武器版整段 +5，而且四屬也一起加 */
  roll?: RollTable
  /** 固定幾檔的（優質、高級、飾品 100%）：[攻擊力, 機率] */
  tiers?: ReadonlyArray<readonly [number, number]>
  /** 命運：只能用在 200 等（含）以下的裝備 */
  maxLevel?: number
  /** 拍賣場 7 日平均單個交易價（楓幣）；沒有資訊＝null */
  avg7d: number | null
  /** 拍賣場目前登錄單個最低價 */
  lowest: number | null
  /** 兩個價都沒有時，截圖上看到的掛單（只給人看，不拿來算） */
  listed?: string
}

/** 預設價的資料日期（價目表要標出來，讓玩家知道可能過時） */
export const PRICE_DATE = '2026-09-19'

/** 1000 台幣 : 250 億楓幣 */
export const MESO_PER_TWD = 25_000_000

/** 防具版的機率（％）。武器版同樣的機率、數值 +5 */
const ROLLS: Record<RollTable, ReadonlyArray<readonly [number, number]>> = {
  fortune: [
    [7, 4],
    [8, 6],
    [9, 31],
    [10, 30],
    [11, 14],
    [12, 7],
    [13, 5],
    [14, 2],
    [15, 1],
  ],
  savior: [
    [10, 35],
    [11, 30],
    [12, 15],
    [13, 8],
    [14, 7],
    [15, 5],
  ],
  star: [
    [11, 10],
    [12, 22],
    [13, 28],
    [14, 18],
    [15, 12],
    [16, 10],
  ],
}

const isWeaponTarget = (target: ScrollTarget) => target === 'weapon1h' || target === 'weapon2h'

// ── 資料 ──
// 一列：[前綴, 後綴, 效果, 7 日均, 目前最低, 掛單]。價格單位「億」，萬以下捨去。

type Effect = Partial<Pick<ScrollDef, 'attack' | 'stat' | 'defense' | 'rate' | 'tiers' | 'roll'>>
type Row = [string, string, Effect, number | null, number | null, string?]

const 億 = 100_000_000

const rolled = (roll: RollTable): Effect => ({ roll })
const fixed = (attack: number, stat = 0, defense = 0): Effect => ({ attack, stat, defense })
const T_PREMIUM_WEAPON: Effect = {
  stat: 3,
  tiers: [
    [9, 50],
    [10, 40],
    [11, 10],
  ],
}
const T_FOUR_FIVE: Effect = {
  tiers: [
    [4, 85],
    [5, 15],
  ],
}
const T_TWO_TO_FOUR: Effect = {
  tiers: [
    [2, 70],
    [3, 20],
    [4, 10],
  ],
}

const TABLE: Record<`${ScrollTarget}.${ScrollKind}`, Row[]> = {
  'armor.magic': [
    ['星彩', '', rolled('star'), null, null],
    ['救世', '', rolled('savior'), null, null],
    ['命運', '', rolled('fortune'), 85, null],
    ['究極的黑暗', '', fixed(9, 2), 139.1191, 131.1111],
    ['V ', '', fixed(8), 35.4444, 35.1111],
    ['X ', '', fixed(7), 12, 22.2222],
    ['RED ', '', fixed(5), 6.3588, 4.4444],
  ],
  'armor.attack': [
    ['星彩', '', rolled('star'), null, null, '掛單 687～900 億'],
    ['救世', '', rolled('savior'), null, null, '掛單 170～230 億'],
    ['命運', '', rolled('fortune'), null, null, '掛單 40～55 億'],
    ['究極的黑暗', '', fixed(9, 2), 163.8888, 186.6666],
    ['V ', '', fixed(8), 70.2753, null],
    ['X ', '', fixed(7), null, 41.2499],
    ['RED ', '', fixed(5), 13.6428, 13.5554],
  ],
  'accessory.magic': [
    ['星彩', '', rolled('star'), null, null, '掛單 226～300 億'],
    ['救世', '', rolled('savior'), null, null, '掛單 110～167 億'],
    ['命運', '', rolled('fortune'), null, null, '掛單 13～40 億'],
    ['究極的黑暗', '', fixed(9), 69.9999, null],
    ['V ', '', fixed(8), 25.5568, 23.4999],
    ['X ', '', fixed(7), 9.4999, 9.1111],
    ['RED ', '', fixed(5), 2.0287, null],
    ['真。極電', '', fixed(4), null, null, '掛單約 9,500 萬'],
    ['', ' 100%', T_TWO_TO_FOUR, 0.042, 0.04],
  ],
  'accessory.attack': [
    ['星彩', '', rolled('star'), null, null, '掛單 999 億'],
    ['救世', '', rolled('savior'), null, 345.6789],
    ['命運', '', rolled('fortune'), 80, null],
    ['究極的黑暗', '', fixed(9), 140.9611, null],
    ['V ', '', fixed(8), 57.5925, null],
    ['X ', '', fixed(7), 25, null],
    ['RED ', '', fixed(5), 4.2004, null],
    ['真。極電', '', fixed(4), null, 1.2222],
    ['優質', ' 100%', T_FOUR_FIVE, 0.3834, null],
    ['', ' 100%', T_TWO_TO_FOUR, 0.0128, 0.0099],
  ],
  'weapon1h.magic': [
    ['星彩', '', rolled('star'), 255.5555, null],
    ['救世', '', rolled('savior'), null, null, '掛單 72～111 億'],
    ['命運', '', rolled('fortune'), null, null, '掛單 20～29 億'],
    ['究極的黑暗', '', fixed(14, 14), 21.8388, 22.2221],
    ['V ', '', fixed(13, 11), 4.8314, null],
    ['X ', '', fixed(12, 10), 2, 3.3333],
    ['RED ', '', fixed(10, 8), 1.9553, 1.9999],
    ['真。極電', '', fixed(9, 5), null, 0.4999],
    ['優質', '', T_PREMIUM_WEAPON, 0.1053, 0.0811],
    ['不滅的傳說', ' 100%', fixed(7, 4), null, 0.5555],
    ['正義', ' 60%', { ...fixed(5, 3), rate: 0.6 }, null, null],
  ],
  'weapon1h.attack': [
    ['星彩', '', rolled('star'), null, null, '掛單 370～440 億'],
    ['救世', '', rolled('savior'), null, null, '掛單 111～200 億'],
    ['命運', '', rolled('fortune'), 50, null],
    ['究極的黑暗', '', fixed(14, 14), 45.0476, null],
    ['V ', '', fixed(13, 11), 6.8619, 6.6666],
    ['X ', '', fixed(12, 10), 3.4999, null],
    ['RED ', '', fixed(10, 8), 1.8952, 1.899],
    ['優質', '', T_PREMIUM_WEAPON, 0.0656, null],
    ['宿命的正義', ' 100%', fixed(7, 5), 0.2999, null],
    ['不滅的傳說', ' 100%', fixed(7, 4), null, 0.3322],
    ['正義', ' 60%', { ...fixed(5, 3), rate: 0.6 }, null, null],
  ],
  'weapon2h.magic': [
    ['星彩', '', rolled('star'), null, null, '掛單 220～225 億'],
    ['救世', '', rolled('savior'), null, null, '掛單 69～99 億'],
    ['命運', '', rolled('fortune'), 31.6825, null],
    ['究極的黑暗', '', fixed(14, 14), 18.3458, null],
    ['V ', '', fixed(13, 11), 3.8816, 3.1111],
    ['X ', '', fixed(12, 10), 1.8533, 1.95],
    ['RED ', '', fixed(10, 8), 1.7506, 1.7888],
    ['真。極電', '', fixed(9, 5), 0.2866, 0.3333],
    ['不滅的傳說 ', ' 100%', fixed(7, 4, 10), null, null, '掛單約 1,800 萬'],
    ['傳說', ' 100%', fixed(5, 4, 10), null, null, '掛單約 2,000 萬'],
  ],
  'weapon2h.attack': [
    ['星彩', '', rolled('star'), null, null, '掛單 278～400 億'],
    ['救世', '', rolled('savior'), null, null, '掛單 110～200 億'],
    ['命運', '', rolled('fortune'), 50, null],
    ['究極的黑暗', '', fixed(14, 14), 46.2691, null],
    ['V ', '', fixed(13, 11), 5.5699, 5.1111],
    ['X ', '', fixed(12, 10), null, null, '掛單約 2～4 億'],
    ['RED ', '', fixed(10, 8), 1.8868, 1.8888],
    ['真。極電', '', fixed(9, 5), null, null, '掛單約 1,000 萬'],
    ['優質', '', T_PREMIUM_WEAPON, 0.0661, 0.0999],
    ['不滅的傳說', ' 100%', fixed(7, 4), null, null, '掛單約 1,900～3,900 萬'],
    ['傳說', ' 100%', fixed(5, 4), null, null, '掛單約 2,500 萬'],
  ],
  'pet.magic': [
    ['星彩', '', rolled('star'), 244.4444, null],
    ['救世', '', rolled('savior'), 106.5384, null],
    ['命運', '', rolled('fortune'), null, null, '掛單 40～49 億'],
    ['究極的黑暗', '', fixed(9), 27.7777, 25.5555],
    ['V ', '', fixed(8), 19.9222, null],
    ['X ', '', fixed(7), 4.3146, null],
    ['RED ', '', fixed(5), 3.1006, null],
    ['真。極電', '', fixed(4), 0.198, 0.175],
    ['高級', ' 100%', T_FOUR_FIVE, 0.0214, null],
  ],
  'pet.attack': [
    ['星彩', '', rolled('star'), null, null, '掛單 388～500 億'],
    ['救世', '', rolled('savior'), null, null, '掛單 135～166 億'],
    ['命運', '', rolled('fortune'), 55, 77.7777],
    ['究極的黑暗', '', fixed(9), 66.6666, 74.9999],
    ['V ', '', fixed(8), 49.9999, null],
    ['X ', '', fixed(7), 15.9999, 25.5555],
    ['RED ', '', fixed(5), 5.2096, 5.1],
    ['真。極電', '', fixed(4), null, 2.5555],
    ['高級', ' 100%', T_FOUR_FIVE, 0.0043, null],
  ],
}

const toMeso = (value: number | null): number | null =>
  value === null ? null : Math.round(value * 億)

function build(): ScrollDef[] {
  const list: ScrollDef[] = []
  for (const [key, rows] of Object.entries(TABLE)) {
    const [target, kind] = key.split('.') as [ScrollTarget, ScrollKind]
    for (const [prefix, suffix, effect, avg, low, listed] of rows) {
      const name = `${prefix.trim()}${prefix.endsWith(' ') ? ' ' : ''}${TARGET_LABEL[target]}${KIND_LABEL[kind]}卷軸${suffix}`
      list.push({
        id: `${target}.${kind}.${prefix.trim() || 'plain'}${suffix.trim() ? `.${suffix.trim()}` : ''}`,
        name,
        target,
        kind,
        rate: effect.rate ?? 1,
        attack: effect.attack ?? 0,
        stat: effect.stat ?? 0,
        defense: effect.defense ?? 0,
        roll: effect.roll,
        tiers: effect.tiers,
        maxLevel: effect.roll === 'fortune' ? 200 : undefined,
        avg7d: toMeso(avg),
        lowest: toMeso(low),
        listed,
      })
    }
  }
  return list
}

export const SCROLLS: readonly ScrollDef[] = build()

const BY_ID = new Map(SCROLLS.map((scroll) => [scroll.id, scroll]))
export const scrollById = (id: string): ScrollDef | undefined => BY_ID.get(id)

// ── 能用在哪個部位 ──
// 規則：卷軸名字寫哪個部位就用在哪。例外：心臟什麼都能上（玩家多半衝武器卷，單雙手挑便宜的），
// 勳章不能上卷。肩膀、腰帶走飾品卷（台服玩家的說法；英文 wiki 說肩膀不能上飾品卷，遇到再改）。

const ARMOR_PARTS = new Set(['帽子', '上衣', '套服', '褲/裙', '鞋子', '手套', '披風'])
const ACCESSORY_PARTS = new Set([
  '臉飾',
  '眼飾',
  '耳環',
  '戒指',
  '墜飾',
  '腰帶',
  '肩膀裝飾',
  '胸章',
  '徽章',
  '口袋道具',
])
/** 確定是雙手的武器種類；不在這兩張表裡的武器，單手雙手都列出來讓玩家挑 */
const TWO_HANDED = new Set([
  '雙手劍',
  '雙手斧',
  '雙手棍',
  '矛',
  '槍',
  '長杖',
  '弓',
  '弩',
  '古代之弓',
  '加農砲',
])
const ONE_HANDED = new Set(['單手斧', '短杖', '短劍', '拳套', '火槍', '指虎', '手杖', '祕卷'])

export interface ScrollTargets {
  targets: ScrollTarget[]
  /** 不是照「名字寫哪就用哪」決定的，畫面上要說出來 */
  note: string
}

export function scrollTargetsFor(part: string): ScrollTargets {
  if (part === '機器心臟') {
    return {
      targets: ['weapon1h', 'weapon2h', 'armor', 'accessory', 'pet'],
      note: '心臟什麼卷軸都能上；一般衝武器卷，單手雙手挑便宜的',
    }
  }
  if (part === '勳章') return { targets: [], note: '勳章不能上卷軸' }
  if (ARMOR_PARTS.has(part)) return { targets: ['armor'], note: '' }
  if (ACCESSORY_PARTS.has(part)) return { targets: ['accessory'], note: '' }
  if (part === '寵物裝備') return { targets: ['pet'], note: '' }
  if (TWO_HANDED.has(part)) return { targets: ['weapon2h'], note: '' }
  if (ONE_HANDED.has(part)) return { targets: ['weapon1h'], note: '' }
  if (SECONDARY_PARTS.has(part)) {
    return { targets: ['armor'], note: '副武器用哪種卷軸還沒確認，先列防具卷' }
  }
  if (isWeaponPart(part)) {
    return {
      targets: ['weapon1h', 'weapon2h'],
      note: `「${part}」還不知道算單手還是雙手，兩種都列出來`,
    }
  }
  return { targets: [], note: `「${part}」不知道能上什麼卷軸` }
}

/** 這件裝備能用的卷軸；物理職業的攻擊力卷排前面、魔法職業的魔力卷排前面 */
export function scrollsFor(part: string, attackKind: ScrollKind): ScrollDef[] {
  const { targets } = scrollTargetsFor(part)
  return SCROLLS.filter((scroll) => targets.includes(scroll.target)).sort(
    (a, b) =>
      Number(b.kind === attackKind) - Number(a.kind === attackKind) ||
      targets.indexOf(a.target) - targets.indexOf(b.target),
  )
}

/** 為什麼這張不能用在這件；空字串＝可以 */
export function blockedReason(scroll: ScrollDef, level: number): string {
  if (scroll.maxLevel && level > scroll.maxLevel) return `限 ${scroll.maxLevel} 等以下的裝備`
  return ''
}

// ── 效果 ──

/** 這張卷軸會骰出哪些數字（固定的就一個） */
export function rollOptions(scroll: ScrollDef): ReadonlyArray<readonly [number, number]> {
  if (scroll.roll) {
    const shift = isWeaponTarget(scroll.target) ? 5 : 0
    return ROLLS[scroll.roll].map(([value, p]) => [value + shift, p] as const)
  }
  if (scroll.tiers) return scroll.tiers
  return [[scroll.attack, 100]]
}

export function expectedRoll(scroll: ScrollDef): number {
  return rollOptions(scroll).reduce((sum, [value, p]) => sum + (value * p) / 100, 0)
}

/** 最常骰到的那個數字：玩家沒填實際骰到多少時用這個 */
export function typicalRoll(scroll: ScrollDef): number {
  return [...rollOptions(scroll)].sort((a, b) => b[1] - a[1])[0][0]
}

/**
 * 一張卷軸加了什麼。roll＝這張實際骰到的攻擊力（有隨機的才有意義）。
 * 武器版的命運／救世／星彩，四屬也加同一個數字（先當作五個一起骰；見待決問題）。
 */
export function scrollEffect(scroll: ScrollDef, roll?: number): NumericOption {
  const attack = scroll.roll || scroll.tiers ? (roll ?? typicalRoll(scroll)) : scroll.attack
  const stat = scroll.roll && isWeaponTarget(scroll.target) ? attack : scroll.stat
  const out: NumericOption = {}
  out[scroll.kind === 'magic' ? 'magicPower' : 'attackPower'] = attack
  if (stat) {
    out.str = stat
    out.dex = stat
    out.int = stat
    out.luk = stat
  }
  if (scroll.defense) out.armor = scroll.defense
  return out
}

// ── 製作台的卷軸層 ──
// stats 是總數、picks 是明細。挑一張＝加進總數、拿掉＝減回去 —— 不從 picks 重算總數，
// 因為同步來的裝備只有總數，玩家也可能自己改過總數。

export interface ScrollLayer {
  used: number
  total: number
  stats: NumericOption
  picks?: Array<{ id: string; roll?: number }>
}

function shift(stats: NumericOption, delta: NumericOption, sign: 1 | -1): NumericOption {
  const out: NumericOption = { ...stats }
  for (const [key, value] of Object.entries(delta) as Array<[keyof NumericOption, number]>) {
    const next = (out[key] ?? 0) + sign * value
    if (next === 0) delete out[key]
    else out[key] = next
  }
  return out
}

const pickEffect = (pick: { id: string; roll?: number }): NumericOption => {
  const scroll = scrollById(pick.id)
  return scroll ? scrollEffect(scroll, pick.roll) : {}
}

/** 用一張。格子滿了就不動 */
export function addPick(layer: ScrollLayer, scroll: ScrollDef, roll?: number): ScrollLayer {
  if (layer.used >= layer.total) return layer
  const pick =
    scroll.roll || scroll.tiers
      ? { id: scroll.id, roll: roll ?? typicalRoll(scroll) }
      : { id: scroll.id }
  return {
    ...layer,
    used: layer.used + 1,
    stats: shift(layer.stats, pickEffect(pick), 1),
    picks: [...(layer.picks ?? []), pick],
  }
}

export function removePick(layer: ScrollLayer, index: number): ScrollLayer {
  const pick = layer.picks?.[index]
  if (!pick) return layer
  return {
    ...layer,
    used: Math.max(0, layer.used - 1),
    stats: shift(layer.stats, pickEffect(pick), -1),
    picks: layer.picks!.filter((_, i) => i !== index),
  }
}

/** 改這張實際骰到的數字 */
export function setPickRoll(layer: ScrollLayer, index: number, roll: number): ScrollLayer {
  const pick = layer.picks?.[index]
  if (!pick || pick.roll === undefined) return layer
  const next = { ...pick, roll }
  return {
    ...layer,
    stats: shift(shift(layer.stats, pickEffect(pick), -1), pickEffect(next), 1),
    picks: layer.picks!.map((p, i) => (i === index ? next : p)),
  }
}

export interface ScrollCost {
  /** 有價的那幾張加起來（楓幣；60% 的算 1/0.6 張） */
  meso: number
  /** 沒有價的張數 —— 不能當 0 算，要讓玩家看到 */
  unpriced: number
}

export function scrollCost(
  picks: ReadonlyArray<{ id: string }> | undefined,
  priceOf: (id: string) => number | null,
): ScrollCost {
  let meso = 0
  let unpriced = 0
  for (const pick of picks ?? []) {
    const scroll = scrollById(pick.id)
    const price = priceOf(pick.id)
    if (!scroll || price === null) unpriced += 1
    else meso += price * expectedCopies(scroll)
  }
  return { meso: Math.round(meso), unpriced }
}

// ── 價錢 ──

/** 預設價：7 日平均，沒有就用目前最低，兩個都沒有＝未定價 */
export function defaultPrice(scroll: ScrollDef): number | null {
  return scroll.avg7d ?? scroll.lowest
}

/** 60% 的卷軸，平均要幾張才成功一張（失敗還會吃掉一格，這裡先不算） */
export function expectedCopies(scroll: ScrollDef): number {
  return 1 / scroll.rate
}

export function formatMeso(meso: number): string {
  const yi = Math.floor(meso / 億)
  const wan = Math.floor((meso % 億) / 10_000)
  if (yi && wan) return `${yi}億 ${wan}萬`
  if (yi) return `${yi}億`
  return `${wan}萬`
}

export function formatTwd(meso: number): string {
  const twd = meso / MESO_PER_TWD
  if (twd >= 10) return `NT$ ${Math.round(twd).toLocaleString()}`
  if (twd >= 1) return `NT$ ${twd.toFixed(1)}`
  return `NT$ ${twd.toFixed(2)}`
}
