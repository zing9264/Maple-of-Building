// 換裝比較引擎：把一整套裝備加總成能力值，並算出換一件之後的差值。
//
// 三件事讓這比「把兩件裝備相減」複雜得多：
//
// 1. 換裝會改變套裝件數。拔掉一件永恆裝可能整階套裝效果消失，那通常比裝備
//    本身的數值還大。所以必須以「整套」為單位重算，不能只看被換掉的那件。
// 2. 無視防禦率是乘法疊加，不能相加。
// 3. 潛能是自由文字，要先經過解析器；解析不出來的必須回報而不是丟掉。
//
// API 的 set_effect 不能直接用：件數兩個方向都會錯，而它又只回傳「已達成」的
// 階層，於是漏報的那幾階連效果內容都拿不到（實測永恆套裝實際 3 件、API 說 2 件，
// 第 3 階的全屬性 +50 完全查不到）。因此件數由實際裝備反推，效果內容優先用
// 自建的 SET_TIERS，未收錄的套裝才退回 API 資料。

import type { SetEffectEntry } from '../services/nexonApi'
import {
  KNOWN_SET_NAMES,
  SET_TIERS,
  countSetPieces,
  hasSetTiers,
  type SetTier,
} from '../data/equipmentSets'
import {
  MULTIPLICATIVE_STATS,
  emptyTotals,
  sumOptions,
  type StatKey,
  type StatTotals,
} from './optionParser'
import type { NumericOption } from './starforce'

/** 一件裝備在比較時需要的資料。與 API 抓下來的裝備、製作台做出來的自製裝備同形。 */
export interface GearForCompare {
  name: string
  part: string
  /** 白：基底 */
  base?: NumericOption
  /** 黃：星力 */
  starforce?: NumericOption
  /** 紫：卷軸 */
  etc?: NumericOption
  /** 藍綠：星火 */
  add?: NumericOption
  potentials?: readonly string[]
  additionalPotentials?: readonly string[]
  /**
   * 武器上的靈魂（寶珠效果、烙印）。不在 item_total_option 裡，也不是潛能 ——
   * 漏掉的話全屬性 4% 這種會整條不見（陰陽師實測 LUK 差 112，補上後與面板完全相同）。
   */
  soul?: readonly string[]
}

export interface AggregatedStats extends StatTotals {
  /** 乘法疊加的項目保留各自的分項，合成時才不會算錯 */
  multiplicative: Partial<Record<StatKey, number[]>>
  /** 每組套裝實際生效的件數 */
  setCounts: Record<string, number>
}

/** API 的底線命名對到解析器的 StatKey */
const OPTION_KEY_MAP: Record<string, StatKey> = {
  str: 'str',
  dex: 'dex',
  int: 'int',
  luk: 'luk',
  maxHp: 'maxHp',
  maxMp: 'maxMp',
  attackPower: 'attackPower',
  magicPower: 'magicPower',
  armor: 'defense',
  bossDamage: 'bossDamage',
  ignoreDefense: 'ignoreDefense',
  damage: 'damage',
  allStat: 'allStat',
  critDamage: 'critDamage',
}

function emptyAggregate(): AggregatedStats {
  return { ...emptyTotals(), multiplicative: {}, setCounts: {} }
}

const FOUR_STATS: readonly StatKey[] = ['str', 'dex', 'int', 'luk']

/**
 * 全屬性一律攤到四項屬性上，不另外保留一個 allStat 欄位。
 *
 * 遊戲的算法就是如此：實測對帳時，INT 的「裝備道具 628%」正是
 * 潛能 INT% 522 + 潛能全屬性% 81 + 裝備全屬性% 25 加起來的結果。
 * 若把 allStat 獨立保存，上層每次用到都得記得再攤一次，遲早會漏。
 */
function addFlat(target: AggregatedStats, stat: StatKey, value: number): void {
  if (!value) return
  if (stat === 'allStat') {
    for (const each of FOUR_STATS) addFlat(target, each, value)
    return
  }
  target.flat[stat] = (target.flat[stat] ?? 0) + value
}

function addPercent(target: AggregatedStats, stat: StatKey, value: number): void {
  if (!value) return
  if (stat === 'allStat') {
    for (const each of FOUR_STATS) addPercent(target, each, value)
    return
  }
  if (MULTIPLICATIVE_STATS.has(stat)) {
    ;(target.multiplicative[stat] ??= []).push(value)
    return
  }
  target.percent[stat] = (target.percent[stat] ?? 0) + value
}

/** 把一層數值（base/starforce/etc/add）併進總計 */
function absorbLayer(target: AggregatedStats, layer: NumericOption | undefined): void {
  if (!layer) return
  for (const [key, value] of Object.entries(layer)) {
    const stat = OPTION_KEY_MAP[key]
    if (!stat) continue
    const num = Number(value ?? 0)
    // 裝備數值層裡 allStat、ignoreDefense、bossDamage、damage 是百分比，其餘都是固定值。
    // damage 曾經漏在名單外：武器星火的「傷害 +4%」被當成固定值丟進 flat.damage，
    // 而換裝差值只讀 percent.damage，結果換武器時星火的傷害% 完全不計。
    // 對帳抓不到這個錯（面板值直接取自 API），是拿遊戲提示框「裝備道具 4%」逐行對才發現的。
    if (
      stat === 'allStat' ||
      stat === 'ignoreDefense' ||
      stat === 'bossDamage' ||
      stat === 'damage'
    ) {
      addPercent(target, stat, num)
    } else {
      addFlat(target, stat, num)
    }
  }
}

/** 把解析器的結果併進總計 */
function absorbParsed(target: AggregatedStats, parsed: StatTotals): void {
  for (const [stat, value] of Object.entries(parsed.flat)) {
    addFlat(target, stat as StatKey, Number(value ?? 0))
  }
  for (const [stat, value] of Object.entries(parsed.percent)) {
    addPercent(target, stat as StatKey, Number(value ?? 0))
  }
  target.unrecognized.push(...parsed.unrecognized)
}

/**
 * 加總的一個零件：一件裝備、武器上的靈魂、或一組套裝效果。
 *
 * 總數對不上的時候，只看「裝備道具 195%」找不到錯在哪 —— 要能攤開成一件一件。
 * 這個軟體遇到的問題幾乎都是特例（某個職業的武器、某種新部位、某條沒看過的詞條），
 * 只有遇到了才知道，所以每一個數字都要能追到它的來源。
 */
export interface EquipmentPart {
  kind: 'item' | 'soul' | 'set'
  /** 道具名稱／套裝名稱 */
  label: string
  /** 部位，或「8 件」 */
  detail: string
  stats: AggregatedStats
  /** 道具才有：基底／星力／卷軸／星火／潛能／附加潛能各自的份 */
  layers?: { label: string; stats: AggregatedStats }[]
}

export interface SetTierStatus {
  count: number
  active: boolean
  /** 這一階的效果，給人看的文字 */
  text: string
}

export interface SetStatus {
  name: string
  /** 實際採用的件數 */
  count: number
  /** API 回報的件數；這組不在 API 回應裡就是 null */
  apiCount: number | null
  /** 件數怎麼來的：從身上道具數出來，或（對照表沒收錄這組）只能信 API */
  countFrom: 'items' | 'api'
  /** 效果內容怎麼來的：自建表，或 API 的文字 */
  tiersFrom: 'table' | 'api'
  tiers: SetTierStatus[]
}

export interface EquipmentBreakdown {
  parts: EquipmentPart[]
  sets: SetStatus[]
  /**
   * 對照表沒收錄的道具。**沒收錄不等於有問題** —— 大部分道具本來就沒有套裝
   * （永續戒指、規範戒指、圖騰…），這份清單只是給偵錯頁參考的。
   */
  unknownItems: string[]
  /**
   * 真的可能害套裝少算的道具：只有在 API 回報某組的件數**比我們數到的多**時才會有內容。
   *
   * 道具本身沒有「屬於哪組套裝」的欄位，但 API 的套裝清單可以反過來當證據：
   * 身上只要有一件某套裝的部件，那一組就會出現在清單裡（七曜 1 件也會列）。
   * 所以清單裡每一組我們都數得一樣多（或更多）的話，沒收錄的那些就是沒套裝的，不必吵。
   */
  suspectItems: string[]
  total: AggregatedStats
}

const TIER_LABELS: Partial<Record<StatKey, string>> = {
  allStat: '全屬性',
  maxHp: '最大HP',
  maxMp: '最大MP',
  attackPower: '攻擊力',
  magicPower: '魔法攻擊力',
  defense: '防禦力',
  bossDamage: 'BOSS傷害',
  ignoreDefense: '無視防禦',
  critDamage: '爆擊傷害',
  damage: '傷害',
}

/** 自建表的一階 → 文字。API 沒回這一階（還沒達成、或整組不在回應裡）時用 */
function tierText(tier: SetTier): string {
  const flat = Object.entries(tier.flat ?? {}).map(
    ([stat, value]) => `${TIER_LABELS[stat as StatKey] ?? stat} +${value}`,
  )
  const percent = Object.entries(tier.percent ?? {}).map(
    ([stat, value]) => `${TIER_LABELS[stat as StatKey] ?? stat} +${value}%`,
  )
  return [...flat, ...percent].join(', ')
}

/** 只給技能的階層（「[綻放佛羅拉 Lv.1]技能可使用」）不是能力值，別丟給解析器當成看不懂的詞條 */
const isSkillOnly = (line: string): boolean => line.includes('技能可使用')

/**
 * 依實際裝備反推套裝件數，取出生效階層的效果。
 *
 * 效果內容優先用自建的 SET_TIERS：API 的 `set-effect` 只回傳「已達成」階層，
 * 而它的件數是錯的，於是漏報的那幾階連效果內容都拿不到（實測永恆套裝實際
 * 3 件、API 說 2 件，第 3 階的全屬性 +50 完全查不到）。未收錄的套裝才退回 API。
 *
 * 件數也一樣分兩種：對照表認得的套裝從道具數；**整組都不在對照表裡**的
 * （那因哈特拼圖這種新部位）我們數不出來，只能信 API —— 不然 0 件等於整組效果消失。
 */
function collectSets(
  itemNames: readonly string[],
  setEffects: readonly SetEffectEntry[],
  characterLevel: number,
): { parts: EquipmentPart[]; sets: SetStatus[]; unknownItems: string[] } {
  const { counts, unknownItems } = countSetPieces(itemNames)
  const apiBySetName = new Map(setEffects.map((entry) => [entry.set_name, entry]))
  const setNames = new Set([...Object.keys(counts), ...apiBySetName.keys()])

  const parts: EquipmentPart[] = []
  const sets: SetStatus[] = []

  for (const setName of setNames) {
    const entry = apiBySetName.get(setName)
    const countable = KNOWN_SET_NAMES.has(setName)
    const count = countable ? (counts[setName] ?? 0) : Number(entry?.total_set_count ?? 0)
    if (count <= 0) continue

    const stats = emptyAggregate()
    const apiTiers = entry?.set_option_full?.length
      ? entry.set_option_full
      : (entry?.set_effect_info ?? [])
    const apiText = new Map(apiTiers.map((tier) => [Number(tier.set_count), tier.set_option]))
    const tiers: SetTierStatus[] = []

    if (hasSetTiers(setName)) {
      for (const tier of SET_TIERS[setName]) {
        const active = tier.count <= count
        tiers.push({ count: tier.count, active, text: apiText.get(tier.count) ?? tierText(tier) })
        if (!active) continue
        for (const [stat, value] of Object.entries(tier.flat ?? {})) {
          addFlat(stats, stat as StatKey, Number(value ?? 0))
        }
        for (const [stat, value] of Object.entries(tier.percent ?? {})) {
          addPercent(stats, stat as StatKey, Number(value ?? 0))
        }
      }
    } else {
      // 未收錄的套裝退回 API 資料，一階效果是「全屬性 +20, 最大HP +1500」這種字串
      for (const tier of apiTiers) {
        const active = Number(tier.set_count) <= count
        const text = String(tier.set_option ?? '')
        tiers.push({ count: Number(tier.set_count), active, text })
        if (!active) continue
        const lines = text.split(/[,\n]/).filter((line) => !isSkillOnly(line))
        absorbParsed(stats, sumOptions(lines, characterLevel))
      }
    }

    sets.push({
      name: setName,
      count,
      apiCount: entry ? Number(entry.total_set_count) : null,
      countFrom: countable ? 'items' : 'api',
      tiersFrom: hasSetTiers(setName) ? 'table' : 'api',
      tiers,
    })
    parts.push({ kind: 'set', label: setName, detail: `${count} 件`, stats })
  }

  // 件數照 API 的套裝（拼圖這種）：成員名稱裡就帶著套裝名，不必再列成「不知道屬於哪組」
  const apiCounted = sets.filter((set) => set.countFrom === 'api').map((set) => set.name)
  return {
    parts,
    sets,
    unknownItems: unknownItems.filter((name) => !apiCounted.some((set) => name.includes(set))),
  }
}

function mergeInto(target: AggregatedStats, part: AggregatedStats): void {
  for (const [stat, value] of Object.entries(part.flat)) {
    target.flat[stat as StatKey] = (target.flat[stat as StatKey] ?? 0) + Number(value ?? 0)
  }
  for (const [stat, value] of Object.entries(part.percent)) {
    target.percent[stat as StatKey] = (target.percent[stat as StatKey] ?? 0) + Number(value ?? 0)
  }
  for (const [stat, values] of Object.entries(part.multiplicative)) {
    ;(target.multiplicative[stat as StatKey] ??= []).push(...(values ?? []))
  }
  target.unrecognized.push(...part.unrecognized)
}

export interface AggregateInput {
  items: readonly GearForCompare[]
  setEffects: readonly SetEffectEntry[]
  characterLevel: number
}

/** 把一整套裝備攤成零件，再加總。總數一律由零件加出來 —— 明細跟總數不可能對不上 */
export function breakdownEquipment(input: AggregateInput): EquipmentBreakdown {
  const parts: EquipmentPart[] = []

  for (const item of input.items) {
    const numeric = (label: string, layer: NumericOption | undefined) => {
      const stats = emptyAggregate()
      absorbLayer(stats, layer)
      return { label, stats }
    }
    const parsed = (label: string, lines: readonly string[] | undefined) => {
      const stats = emptyAggregate()
      absorbParsed(stats, sumOptions([...(lines ?? [])], input.characterLevel))
      return { label, stats }
    }
    const layers = [
      numeric('基底', item.base),
      numeric('星力', item.starforce),
      numeric('卷軸', item.etc),
      numeric('星火', item.add),
      parsed('潛能', item.potentials),
      parsed('附加潛能', item.additionalPotentials),
    ]
    const stats = emptyAggregate()
    for (const layer of layers) mergeInto(stats, layer.stats)
    parts.push({ kind: 'item', label: item.name, detail: item.part, stats, layers })

    if (item.soul?.length) {
      const soul = emptyAggregate()
      absorbParsed(soul, sumOptions([...item.soul], input.characterLevel))
      parts.push({
        kind: 'soul',
        label: `靈魂（${item.name}）`,
        detail: item.soul.join('、'),
        stats: soul,
      })
    }
  }

  const collected = collectSets(
    input.items.map((i) => i.name),
    input.setEffects,
    input.characterLevel,
  )
  parts.push(...collected.parts)

  const total = emptyAggregate()
  for (const part of parts) mergeInto(total, part.stats)
  total.setCounts = Object.fromEntries(collected.sets.map((set) => [set.name, set.count]))
  // 對照表查不到的裝備可能讓套裝件數低估，必須讓使用者知道
  for (const name of collected.unknownItems) {
    if (input.setEffects.some((s) => s.set_name.includes(name))) total.unrecognized.push(name)
  }

  const undercounted = collected.sets.some(
    (set) => set.apiCount !== null && set.apiCount > set.count,
  )
  return {
    parts,
    sets: collected.sets,
    unknownItems: collected.unknownItems,
    suspectItems: undercounted ? collected.unknownItems : [],
    total,
  }
}

/** 把一整套裝備加總成能力值 */
export function aggregateEquipment(input: AggregateInput): AggregatedStats {
  return breakdownEquipment(input).total
}

/** 乘法疊加合成：1 − ∏(1 − v/100)，回傳百分比 */
export function combineMultiplicative(values: readonly number[] | undefined): number {
  if (!values?.length) return 0
  const remaining = values.reduce((acc, v) => acc * (1 - v / 100), 1)
  return (1 - remaining) * 100
}

export interface StatDiff {
  stat: StatKey
  kind: 'flat' | 'percent'
  before: number
  after: number
  delta: number
}

export interface SetCountChange {
  setName: string
  before: number
  after: number
}

export interface SwapResult {
  before: AggregatedStats
  after: AggregatedStats
  diffs: StatDiff[]
  /** 換裝造成的套裝件數變化 —— 通常比裝備本身的數值影響更大 */
  setChanges: SetCountChange[]
  /** 解析不出來的潛能字串，代表這次比較有漏算 */
  unrecognized: string[]
}

const round = (n: number): number => Math.round(n * 1000) / 1000

function collectDiffs(before: AggregatedStats, after: AggregatedStats): StatDiff[] {
  const diffs: StatDiff[] = []

  const keys = new Set<StatKey>([
    ...(Object.keys(before.flat) as StatKey[]),
    ...(Object.keys(after.flat) as StatKey[]),
  ])
  for (const stat of keys) {
    const b = before.flat[stat] ?? 0
    const a = after.flat[stat] ?? 0
    if (a !== b) diffs.push({ stat, kind: 'flat', before: b, after: a, delta: round(a - b) })
  }

  const percentKeys = new Set<StatKey>([
    ...(Object.keys(before.percent) as StatKey[]),
    ...(Object.keys(after.percent) as StatKey[]),
    ...(Object.keys(before.multiplicative) as StatKey[]),
    ...(Object.keys(after.multiplicative) as StatKey[]),
  ])
  for (const stat of percentKeys) {
    const b = MULTIPLICATIVE_STATS.has(stat)
      ? combineMultiplicative(before.multiplicative[stat])
      : (before.percent[stat] ?? 0)
    const a = MULTIPLICATIVE_STATS.has(stat)
      ? combineMultiplicative(after.multiplicative[stat])
      : (after.percent[stat] ?? 0)
    if (round(a) !== round(b)) {
      diffs.push({
        stat,
        kind: 'percent',
        before: round(b),
        after: round(a),
        delta: round(a - b),
      })
    }
  }

  return diffs.sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta))
}

/** 把兩份加總結果整理成差異報告 */
function compare(before: AggregatedStats, after: AggregatedStats): SwapResult {
  const setNames = new Set([...Object.keys(before.setCounts), ...Object.keys(after.setCounts)])
  const setChanges: SetCountChange[] = []
  for (const setName of setNames) {
    const b = before.setCounts[setName] ?? 0
    const a = after.setCounts[setName] ?? 0
    if (a !== b) setChanges.push({ setName, before: b, after: a })
  }

  return {
    before,
    after,
    diffs: collectDiffs(before, after),
    setChanges,
    unrecognized: [...new Set([...before.unrecognized, ...after.unrecognized])],
  }
}

export interface LoadoutReplacement {
  /** 要換掉的裝備在 items 裡的位置 */
  index: number
  /** 換上的裝備；null 代表直接拔掉 */
  replacement: GearForCompare | null
}

export interface LoadoutInput extends AggregateInput {
  replacements: readonly LoadoutReplacement[]
}

/**
 * 一次替換多件，算出整套的前後差異。
 *
 * 為什麼要有這個而不是把單件比較跑很多次：套裝件數是整套一起算的，
 * 分開跑再把差值相加會重複計算套裝階層的得失。例如同時換掉兩件永恆裝，
 * 分開算會各自認為「只掉一件、階層還在」，合起來卻已經掉了一整階。
 *
 * 同一個位置重複指定時以最後一筆為準；超出範圍的位置直接忽略。
 */
export function computeLoadoutDelta(input: LoadoutInput): SwapResult {
  const before = aggregateEquipment(input)

  const byIndex = new Map<number, GearForCompare | null>()
  for (const entry of input.replacements) {
    if (entry.index < 0 || entry.index >= input.items.length) continue
    byIndex.set(entry.index, entry.replacement)
  }

  const afterItems = input.items.filter((_, index) => !byIndex.has(index))
  for (const replacement of byIndex.values()) {
    if (replacement) afterItems.push(replacement)
  }

  return compare(before, aggregateEquipment({ ...input, items: afterItems }))
}

export interface SwapInput extends AggregateInput {
  /** 要換掉的裝備名稱；找不到時視為「純新增」 */
  replaceName: string
  /** 以位置指定要換掉的那件。身上可能同時戴兩顆同名戒指，只給名稱會兩顆一起拔掉 */
  replaceIndex?: number
  /** 換上的裝備；null 代表直接拔掉 */
  replacement: GearForCompare | null
}

/**
 * 算出換一件裝備前後的差異。
 *
 * 刻意重算整套而不是把兩件相減 —— 換裝會改變套裝件數，
 * 而掉一階套裝效果的影響往往比裝備本身還大。
 */
export function computeSwapDelta(input: SwapInput): SwapResult {
  const before = aggregateEquipment(input)

  const afterItems =
    input.replaceIndex !== undefined
      ? input.items.filter((_, index) => index !== input.replaceIndex)
      : input.items.filter((i) => i.name !== input.replaceName)
  if (input.replacement) afterItems.push(input.replacement)

  return compare(before, aggregateEquipment({ ...input, items: afterItems }))
}
