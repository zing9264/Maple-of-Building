// 方塊：機率模型與「親手點」的抽樣。純函式。
//
// 資料：
// - 詞條本身（有哪些詞、數值多少）走 potentials.json —— 跟製作台、裝備上的字一模一樣。
// - 每條詞「多常出現」與「每一排出同階的機率」走**台服官方**公告（tmsCubeOdds.json）。
//   官方的屬性名跟我們的詞條 key 幾乎同名，逐條對得上，不用靠翻譯猜。
// - 每一顆方塊有自己的權重（結合方塊的爆擊、無視、總傷特別高），所以池子要分方塊算。
//
// 模型：每一排先決定是同階還是低一階（sameTier），再從那一階的池子抽一條。
// 忽略「同類詞最多幾條」的上限 —— 目標詞（主屬、攻%、BOSS）不太會撞到，影響很小。
//
// 成功機率是精確算的（不是蒙地卡羅）：把每一排抽到的詞分成「能滿足哪幾個目標」的類，
// 最多 3 個目標＝8 類，6 排＝8^6 種組合，逐一檢查能不能配對。

import { subcategoryOf } from '@/building/data/partSubcategory'
import {
  OFFICIAL_CUBE,
  officialLineRank,
  officialPoolRows,
  officialTierUp,
  optionKey,
  type OfficialCubeId,
} from '@/building/data/twCubeOdds'
import {
  POTENTIAL_RANKS,
  potentialLines,
  type PotentialRank,
  type PotentialSlot,
} from '@/building/data/potentials'

// ── 方塊 ──

export type CubeId = 'hexa' | 'restore' | 'combine' | 'additional' | 'restoreAdditional'

export interface CubeDef {
  id: CubeId
  name: string
  slot: PotentialSlot
  /** 一次出幾排（閃炫 6 排挑 3） */
  positions: number
  /** 可以鎖一條、只重骰另外兩條（要 500 神祕的氣息） */
  lock: boolean
  /**
   * 洗完可以選要不要換（左邊原本、右邊新洗的）。
   * false＝洗了就直接蓋掉，不能反悔（珍貴附加）。閃炫是 6 挑 3，不看這個。
   */
  choose: boolean
  /** 結合方塊：先挑一條，只重骰那一條 */
  single?: boolean
  note: string
}

export const CUBES: readonly CubeDef[] = [
  {
    id: 'hexa',
    name: '閃炫方塊',
    slot: 'main',
    positions: 6,
    lock: false,
    choose: true,
    note: '列 6 條，自己挑 3 條',
  },
  {
    id: 'restore',
    name: '恢復方塊',
    slot: 'main',
    positions: 3,
    lock: true,
    choose: true,
    note: '鎖 1 條，重骰 2 條（每次 500 神祕的氣息）；洗完可以選要不要換',
  },
  {
    id: 'combine',
    name: '結合方塊',
    slot: 'main',
    positions: 3,
    lock: false,
    choose: true,
    single: true,
    note: '方塊隨機挑一條；可以重新使用，或洗掉那一條',
  },
  {
    id: 'additional',
    name: '珍貴附加方塊',
    slot: 'additional',
    positions: 3,
    lock: false,
    choose: false,
    note: '附加潛能重骰三條；直接蓋掉，不能反悔',
  },
  {
    id: 'restoreAdditional',
    name: '恢復附加方塊',
    slot: 'additional',
    positions: 3,
    lock: false,
    choose: true,
    note: '附加潛能重骰三條；可以還原，不能鎖',
  },
]

export const cubeById = (id: CubeId): CubeDef => CUBES.find((cube) => cube.id === id)!

/** 神祕的氣息：一次鎖 500，每週上限 2000 → 一週 4 次 */
export const ESSENCE_PER_LOCK = 500
export const LOCKS_PER_WEEK = 4

// ── 詞條種類：找「同種類、更高階」的詞用（例如要 INT +10%，出 13% 也算） ──

const TW_RULES: Array<[RegExp, (m: RegExpMatchArray) => string]> = [
  [/^(STR|DEX|INT|LUK) \+\d+%$/, (m) => `${m[1]}%`],
  [/^(STR|DEX|INT|LUK) \+\d+$/, (m) => m[1]],
  [/^全屬性 \+\d+%$/, () => 'ALL%'],
  [/^全屬性 \+\d+$/, () => 'ALL'],
  [/^最大(HP|MP) \+\d+%$/, (m) => `${m[1]}%`],
  [/^最大(HP|MP) \+\d+$/, (m) => m[1]],
  [/^物理攻擊力 \+\d+%$/, () => 'ATT%'],
  [/^物理攻擊力 \+\d+$/, () => 'ATT'],
  [/^魔法攻擊力 \+\d+%$/, () => 'MATT%'],
  [/^魔法攻擊力 \+\d+$/, () => 'MATT'],
  [/^攻擊BOSS怪物時傷害增加 \+(\d+)%$/, (m) => `BOSS#${m[1]}`],
  [/^無視怪物防禦力 \+(\d+)%$/, (m) => `IED#${m[1]}`],
  [/^總傷害 \+\d+%$/, () => 'DMG'],
  [/^爆擊機率 \+\d+%$/, () => 'CRIT'],
  [/^爆擊傷害 \+\d+%$/, () => 'CDMG'],
  [/^所有技能冷卻時間 -(\d+)秒$/, (m) => `CD#${m[1]}`],
  [/^以角色等級為準每9級 (STR|DEX|INT|LUK) \+\d+$/, (m) => `${m[1]}/LV`],
  [/^道具掉落率 \+\d+%$/, () => 'DROP'],
  [/^楓幣獲得量 \+\d+%$/, () => 'MESO'],
  [/^被擊中時有\d+%機率無視(\d+)%傷害$/, (m) => `GUARD#${m[1]}`],
  [/^防禦力 \+\d+%$/, () => 'DEF%'],
  [/^防禦力 \+\d+$/, () => 'DEF'],
]

/** 台服詞條的種類（INT%、BOSS#40…）；拿來找「同種類、更高階」的詞 */
export const twKind = (text: string): string | null => {
  for (const [re, key] of TW_RULES) {
    const m = text.match(re)
    if (m) return key(m)
  }
  return null
}

/** 詞條裡第一個數字（INT +13% → 13；冷卻 -2 秒 → 2） */
export const lineValue = (text: string): number => Number(text.match(/\d+/)?.[0] ?? 0)

// ── 池子：照台服官方的逐條佔比 ──

export interface PoolLine {
  text: string
  /** 在這一階的池子裡抽到它的機率（0～1，整個池子加起來是 1） */
  p: number
}

export interface Pool {
  rank: PotentialRank
  lines: PoolLine[]
  /** 官方有、我們的詞條表沒有的（機率算進去了，但沒有對應的字）—— 偵錯用 */
  missing: string[]
  /** 我們有、官方沒列的詞（機率當 0，洗不出來）—— 偵錯用 */
  extra: string[]
}

/**
 * 某個部位、某個階級、某顆方塊的詞池。
 *
 * 機率照台服官方（tmsCubeOdds.json）：官方給的是「這一條在同階池裡的佔比」，
 * 一顆方塊一份，結合方塊跟其他方塊的權重不一樣，所以池子要分方塊算。
 * 詞條的**文字與數值**照 potentials.json（跟裝備上的字一模一樣）。
 */
/**
 * 算好的詞池留著重用。
 *
 * 一個池子要把官方機率（36 萬字的 JSON）跟我們的詞條表對起來，不便宜；而規劃頁一格會問
 * 幾百次「這個部位這一階的池子長怎樣」—— 每次重建的話整頁要好幾秒。池子只吃
 * 部位／等級／階級／孔位，同樣的輸入一定同樣的結果，所以直接記起來。
 *
 * 回傳的池子**不可以改**（大家共用同一份）。
 */
const POOL_CACHE = new Map<string, Pool | null>()

export function pool(
  cube: CubeId,
  subcategory: string,
  level: number,
  rank: PotentialRank,
  slot: PotentialSlot,
): Pool | null {
  const key = `${cube}|${subcategory}|${level}|${rank}|${slot}`
  const cached = POOL_CACHE.get(key)
  if (cached !== undefined) return cached
  const built = buildPool(cube, subcategory, level, rank, slot)
  POOL_CACHE.set(key, built)
  return built
}

function buildPool(
  cube: CubeId,
  subcategory: string,
  level: number,
  rank: PotentialRank,
  slot: PotentialSlot,
): Pool | null {
  if (!(cube in OFFICIAL_CUBE)) return null
  const odds = officialPoolRows(cube as OfficialCubeId, subcategory, rank)
  if (!odds) return null

  // 用未過濾的詞條表：排除清單不分階級，會誤砍掉低一階真的抽得到的詞
  const ours = potentialLines(subcategory, level, rank, slot, true)
  // 同一個 key 可能對到好幾條詞（無視傷害的「點」與「%」），官方只給一個佔比 → 平分
  const byKey = new Map<string, string[]>()
  for (const line of ours) {
    const key = optionKey(line.name)
    byKey.set(key, [...(byKey.get(key) ?? []), line.text])
  }

  const lines: PoolLine[] = []
  const missing: string[] = []
  for (const [key, probs] of odds) {
    const texts = byKey.get(key)
    const total = probs.reduce((sum, p) => sum + p, 0)
    if (!texts?.length) {
      if (total > 0) missing.push(key)
      continue
    }
    if (texts.length === probs.length && probs.length > 1) {
      // 同一個名字好幾條（冷卻 −1／−2 秒、無視傷害 20／40%）：數值越大越稀有，照這個配
      const sorted = [...texts].sort((a, b) => lineValue(a) - lineValue(b))
      const desc = [...probs].sort((a, b) => b - a)
      sorted.forEach((text, i) => lines.push({ text, p: desc[i] }))
    } else {
      for (const text of texts) lines.push({ text, p: total / texts.length })
    }
  }
  const extra = ours.filter((line) => !odds.has(optionKey(line.name))).map((line) => line.text)

  const total = lines.reduce((sum, line) => sum + line.p, 0)
  if (!total) return null
  return {
    rank,
    lines: lines.map((line) => ({ ...line, p: line.p / total })),
    missing,
    extra,
  }
}

const lowerRank = (rank: PotentialRank): PotentialRank | null => {
  const index = POTENTIAL_RANKS.indexOf(rank)
  return index > 0 ? POTENTIAL_RANKS[index - 1] : null
}

export interface CubeSetup {
  cube: CubeDef
  rank: PotentialRank
  /** 每一排：同階機率、同階池、低一階池（沒有低一階的池子＝null，那一排掉階就洗不到目標） */
  positions: Array<{ sameTier: number; same: Pool; lower: Pool | null }>
  /** 官方有、我們沒有的詞（偵錯頁列出來） */
  missing: string[]
}

export function cubeSetup(
  cube: CubeDef,
  item: { part: string; name: string; level: number },
  rank: PotentialRank,
): CubeSetup | null {
  const subcategory = subcategoryOf(item.part, item.name)
  if (!subcategory) return null
  const same = pool(cube.id, subcategory, item.level, rank, cube.slot)
  if (!same) return null
  const lowerId = lowerRank(rank)
  const lower = lowerId ? pool(cube.id, subcategory, item.level, lowerId, cube.slot) : null
  // 逐排同階率照官方（恢復的第三排：稀有 15%、罕見 10%、傳說 5%；閃炫固定 100/20/15）
  const tiers = officialLineRank(cube.id as OfficialCubeId, rank) ?? [1]
  const positions = Array.from({ length: cube.positions }, (_, i) => ({
    sameTier: tiers[i % tiers.length] ?? 1,
    same,
    lower,
  }))
  return { cube, rank, positions, missing: same.missing }
}

/** 這一排抽到某一條詞的機率 */
function lineChance(position: CubeSetup['positions'][number], text: string): number {
  const same = position.same.lines.find((line) => line.text === text)?.p ?? 0
  const lower = position.lower?.lines.find((line) => line.text === text)?.p ?? 0
  return position.sameTier * same + (1 - position.sameTier) * lower
}

// ── 排他上限：同一類詞最多幾條 ──
// 一條已經出到上限的類，後面的排就抽不到它，剩下的詞機率跟著放大。
// 「無視防禦／BOSS 傷害／掉落率最多三條」那一條沒有加 —— 遊戲裡看得到閃炫同時出四條無視防禦，
// 而且那篇對照用的計算機也沒加。

interface CapGroup {
  id: string
  max: number
  match: (text: string) => boolean
}

const CAP_GROUPS: readonly CapGroup[] = [
  { id: 'skill', max: 1, match: (t) => t.startsWith('可以使用<實用的') },
  { id: 'invincibleTime', max: 1, match: (t) => t.startsWith('被擊中後無敵時間') },
  {
    id: 'guard',
    max: 2,
    match: (t) => /^被擊中時有\d+%機率(無視|在\d+秒內無敵)/.test(t),
  },
]

const capIndexOf = (text: string): number => CAP_GROUPS.findIndex((g) => g.match(text))

// ── 目標與成功機率 ──

/** 一個目標＝一排要出現其中任一條（「INT +13% 或 INT +10%」） */
export type Target = string[]

/** 最多 3 個目標：這些詞各能滿足哪幾個目標 */
function canMatch(classes: number[], targetCount: number): boolean {
  // 小到可以暴力：試所有「每個目標配哪一排」
  const full = (1 << targetCount) - 1
  const go = (index: number, used: number): boolean => {
    if (used === full) return true
    if (index >= classes.length) return false
    if (go(index + 1, used)) return true
    const free = classes[index] & ~used
    for (let t = 0; t < targetCount; t++) {
      if (free & (1 << t) && go(index + 1, used | (1 << t))) return true
    }
    return false
  }
  return go(0, 0)
}

/**
 * 一顆方塊洗出目標的機率。positions 是這次實際重骰的那幾排（鎖了一條就只剩兩排）。
 * 目標比重骰的排數多 → 0。
 */
export function successChance(
  positions: CubeSetup['positions'],
  targets: readonly Target[],
): number {
  const count = targets.length
  if (!count) return 1
  if (count > positions.length) return 0

  /**
   * 每一排：把詞分成「能滿足哪幾個目標」× 「屬於哪個排他類」的格子。
   * 排他類滿了之後那一類抽不到，所以機率要在抽的時候按剩下的重新正規化。
   */
  const dist = positions.map((position) => {
    const cells = new Map<string, number>()
    const texts = new Set([
      ...position.same.lines.map((l) => l.text),
      ...(position.lower?.lines.map((l) => l.text) ?? []),
    ])
    for (const text of texts) {
      let mask = 0
      targets.forEach((target, t) => {
        if (target.includes(text)) mask |= 1 << t
      })
      const cap = capIndexOf(text)
      const key = `${mask},${cap}`
      cells.set(key, (cells.get(key) ?? 0) + lineChance(position, text))
    }
    return [...cells].map(([key, p]) => {
      const [mask, cap] = key.split(',').map(Number)
      return { mask, cap, p }
    })
  })

  // 狀態＝已經收集到的「有用的類」＋每個排他類用掉幾條。
  const startCaps = CAP_GROUPS.map(() => 0).join('')
  let states = new Map<string, number>([[`|${startCaps}`, 1]])
  for (const row of dist) {
    const next = new Map<string, number>()
    for (const [key, p] of states) {
      const [have, capsKey] = key.split('|')
      const caps = capsKey.split('').map(Number)
      // 滿了的類抽不到 → 只在剩下的裡面抽，機率放大
      const usable = row.filter((cell) => cell.cap < 0 || caps[cell.cap] < CAP_GROUPS[cell.cap].max)
      const left = usable.reduce((sum, cell) => sum + cell.p, 0)
      if (!left) continue
      for (const cell of usable) {
        const list = have ? have.split(',').map(Number) : []
        let nextList = list
        if (cell.mask && list.filter((x) => x === cell.mask).length < count) {
          nextList = [...list, cell.mask].sort((a, b) => a - b)
        }
        const nextCaps = [...caps]
        if (cell.cap >= 0) nextCaps[cell.cap] += 1
        const k = `${nextList.join(',')}|${nextCaps.join('')}`
        next.set(k, (next.get(k) ?? 0) + (p * cell.p) / left)
      }
    }
    states = next
  }
  let total = 0
  for (const [key, p] of states) {
    const have = key.split('|')[0]
    if (have && canMatch(have.split(',').map(Number), count)) total += p
  }
  return total
}

/**
 * 另一種目標：**總和達標**。
 *
 * 玩家真正在意的常常不是「哪三條詞」，而是「主屬性加起來夠不夠」——
 * 頂 13+13+13＝39%、次頂 13+13+10＝36%、次次頂 33%（13+10+10 或 13+13+7 全屬都算）。
 * 每一條詞值多少由 value() 決定（手套做爆傷時：8% 爆傷算 8、INT 13% 算 13、全屬 10% 算 10…），
 * 閃炫是 6 條挑 3，所以只留最好的 keep 條。
 */
export interface SumTarget {
  /** 這條詞對目標的貢獻；不相干的詞回 0 */
  value: (text: string) => number
  /** 總和要達到多少 */
  min: number
  /** 最後留幾條（閃炫 6 挑 3 → 3；恢復鎖一條之後只剩兩排 → 2） */
  keep: number
  /** 已經鎖住那幾條的貢獻 */
  base?: number
}

/** 總和達標的機率。一樣是精確算的，而且照樣套排他上限 */
export function successSum(positions: CubeSetup['positions'], spec: SumTarget): number {
  const base = spec.base ?? 0
  if (base >= spec.min) return 1
  const keep = Math.min(spec.keep, positions.length)

  const dist = positions.map((position) => {
    const cells = new Map<string, number>()
    const texts = new Set([
      ...position.same.lines.map((l) => l.text),
      ...(position.lower?.lines.map((l) => l.text) ?? []),
    ])
    for (const text of texts) {
      const key = `${spec.value(text)},${capIndexOf(text)}`
      cells.set(key, (cells.get(key) ?? 0) + lineChance(position, text))
    }
    return [...cells].map(([key, p]) => {
      const [value, cap] = key.split(',').map(Number)
      return { value, cap, p }
    })
  })

  // 狀態＝目前留著的那幾條的值（由大到小，最多 keep 條）＋排他類用掉幾條
  const startCaps = CAP_GROUPS.map(() => 0).join('')
  let states = new Map<string, number>([[`|${startCaps}`, 1]])
  for (const row of dist) {
    const next = new Map<string, number>()
    for (const [key, p] of states) {
      const [kept, capsKey] = key.split('|')
      const caps = capsKey.split('').map(Number)
      const values = kept ? kept.split(',').map(Number) : []
      const usable = row.filter((cell) => cell.cap < 0 || caps[cell.cap] < CAP_GROUPS[cell.cap].max)
      const left = usable.reduce((sum, cell) => sum + cell.p, 0)
      if (!left) continue
      for (const cell of usable) {
        const nextValues = [...values, cell.value].sort((a, b) => b - a).slice(0, keep)
        const nextCaps = [...caps]
        if (cell.cap >= 0) nextCaps[cell.cap] += 1
        const k = `${nextValues.join(',')}|${nextCaps.join('')}`
        next.set(k, (next.get(k) ?? 0) + (p * cell.p) / left)
      }
    }
    states = next
  }

  let total = 0
  for (const [key, p] of states) {
    const kept = key.split('|')[0]
    const sum = kept ? kept.split(',').reduce((n, v) => n + Number(v), 0) : 0
    if (base + sum >= spec.min) total += p
  }
  return total
}

export interface Expectation {
  /** 一顆的成功機率 */
  p: number
  mean: number
  median: number
  /** 運氣差的那 10%：要這麼多顆以上 */
  p90: number
}

export function expectation(p: number): Expectation | null {
  if (!(p > 0)) return null
  if (p >= 1) return { p: 1, mean: 1, median: 1, p90: 1 }
  const quantile = (q: number) => Math.max(1, Math.ceil(Math.log(1 - q) / Math.log(1 - p)))
  return { p, mean: 1 / p, median: quantile(0.5), p90: quantile(0.9) }
}

/**
 * 從現在的三排洗到目標，用這顆方塊要幾顆。
 * 可以鎖的方塊：現在已經有的目標詞鎖一條（只鎖第一排那條 —— 第一排一定同階），
 * 其餘兩排重骰。
 */
export function planCube(
  setup: CubeSetup,
  current: readonly string[],
  targets: readonly Target[],
  /** 玩家鎖的是第幾排；不給＝第一排是目標詞就鎖它 */
  lockAt?: number | null,
): { expectation: Expectation | null; locked: string | null; rolls: number } {
  // 結合方塊：用一顆＝方塊隨機挑一條（三條各 1/3）。挑到已經是目標的那條就重新使用
  // （再花一顆）；挑到還沒好的那條才洗。所以缺 k 條時，一顆有 k/3 的機率挑到要洗的、
  // 再乘上洗中剩下任一個目標的機率。每補好一條，k 少一，一段一段加起來。
  if (setup.cube.single) {
    const remaining = [...targets]
    const keep = current.filter((text) => {
      const i = remaining.findIndex((target) => target.includes(text))
      if (i < 0) return false
      remaining.splice(i, 1)
      return true
    })
    if (!remaining.length) return { expectation: expectation(1), locked: null, rolls: 1 }
    if (keep.length + remaining.length > setup.positions.length) {
      return { expectation: null, locked: null, rolls: 1 }
    }
    const n = setup.positions.length
    let mean = 0
    let variance = 0
    const left = [...remaining]
    while (left.length) {
      const k = left.length
      // 洗一次中剩下任一個目標的機率
      const union = [...new Set(left.flat())]
      const q = successChance([setup.positions[0]], [union])
      const p = (k / n) * q
      if (!(p > 0)) return { expectation: null, locked: null, rolls: 1 }
      mean += 1 / p
      variance += (1 - p) / (p * p)
      // 最可能先中的那個目標先補好
      const each = left.map((target) => successChance([setup.positions[0]], [target]))
      left.splice(each.indexOf(Math.max(...each)), 1)
    }
    // 幾段幾何分布相加：中位數與最壞 10% 用常態近似
    const sd = Math.sqrt(variance)
    return {
      expectation: {
        p: 1 / mean,
        mean,
        median: Math.max(remaining.length, Math.round(mean - 0.1 * sd)),
        p90: Math.ceil(mean + 1.2816 * sd),
      },
      locked: null,
      rolls: 1,
    }
  }
  if (setup.cube.lock && lockAt !== null) {
    const at = lockAt ?? 0
    const text = current[at]
    const targetIndex = text ? targets.findIndex((target) => target.includes(text)) : -1
    if (targetIndex >= 0) {
      const rest = targets.filter((_, i) => i !== targetIndex)
      const p = successChance(
        setup.positions.filter((_, i) => i !== at),
        rest,
      )
      return { expectation: expectation(p), locked: text, rolls: setup.positions.length - 1 }
    }
  }
  const p = successChance(setup.positions, targets)
  return { expectation: expectation(p), locked: null, rolls: setup.positions.length }
}

/** 一條詞當目標：接受它、以及同種類更高的（要 INT +10% 的時候出 13% 也算） */
export function targetFor(text: string, setup: CubeSetup): Target {
  const kind = twKind(text)
  if (!kind || kind.includes('#')) return [text]
  const all = [...setup.positions[0].same.lines, ...(setup.positions[0].lower?.lines ?? [])].map(
    (line) => line.text,
  )
  return [
    ...new Set([text, ...all.filter((t) => twKind(t) === kind && lineValue(t) > lineValue(text))]),
  ]
}

// ── 最省的洗法（自製期望的成本）：型別在這裡，路線在 targets.ts ──
// 目標是「這件裝備達到的那一檔（幾分）」而不是「這三個字」，所以實際的路線計算搬到
// targets.ts 的 scoreCostPlans —— 它要用速查表的分數。這裡只留大家共用的型別與格式化。

/** 方塊一顆幾台幣（沒價＝null，那種洗法只列顆數、不參加比價） */
export type CubePrice = (id: CubeId) => number | null

export interface CostStep {
  cube: CubeDef
  /** 這一段的期望顆數 */
  mean: number
  /** 這一段要鎖幾次（用氣息） */
  locks: number
  /** 這一段在做什麼（給人看） */
  what: string
}

export interface CostPlan {
  label: string
  steps: CostStep[]
  /** 總期望顆數（各種方塊加起來） */
  cubes: number
  /** 哪一種方塊各幾顆 —— 看耗量要看這個，不是總數 */
  byCube: Array<{ cube: CubeDef; mean: number; twd: number | null }>
  /** 總價；有任何一段沒價＝null */
  twd: number | null
  /** 要鎖幾次 */
  locks: number
  /** 鎖詞要用掉的神祕的氣息 */
  essence: number
  /** 氣息每週只有 2000（4 次），所以最少要幾週 */
  weeks: number
}

// ── 升階：從現在這一階洗上去要幾顆 ──
//
// 洗詞條跟升階是同一顆方塊的兩件事：洗下去先決定階級、再抽那一階的詞。所以「稀有的附加
// 洗到傳說 4 分」不是 4 分難，**是升階難** —— 珍貴附加一路上去期望 272 顆，洗詞那段只有
// 幾顆。少算這一段，附加的建議會便宜十幾倍。
//
// 每一階各自挑最省的方塊（主潛能獨特→傳說：恢復 2.1% 比閃炫 1.35% 划算），沒有價就挑
// 機率最高的 —— 顆數照樣列得出來。

/** 官方升階表沒收的方塊（結合只洗一條，不升階）＝機率 0 */
const rankUpChance = (cube: CubeDef, from: PotentialRank, to: PotentialRank): number =>
  officialTierUp(cube.id as OfficialCubeId, from)?.[to] ?? 0

/**
 * 從 from 洗到 to 的期望顆數（一階一階算）。
 *   []   —— 已經在這一階（或更高），不用升
 *   null —— 中間有一階沒有方塊洗得上去，這條路走不通
 */
export function rankUpSteps(
  slot: PotentialSlot,
  from: PotentialRank,
  to: PotentialRank,
  price: CubePrice,
): CostStep[] | null {
  const start = POTENTIAL_RANKS.indexOf(from)
  const end = POTENTIAL_RANKS.indexOf(to)
  if (start < 0 || end < 0) return null
  if (start >= end) return []
  const steps: CostStep[] = []
  for (let i = start; i < end; i++) {
    const a = POTENTIAL_RANKS[i]
    const b = POTENTIAL_RANKS[i + 1]
    const options = CUBES.filter((cube) => cube.slot === slot)
      .map((cube) => ({ cube, p: rankUpChance(cube, a, b) }))
      .filter((option) => option.p > 0)
    if (!options.length) return null
    // 有價就比錢，沒價就比機率 —— 兩種情況都要挑得出一個
    const best = options.reduce((champion, option) => {
      const cost = (o: (typeof options)[number]) => {
        const unit = price(o.cube.id)
        return unit === null ? Infinity : unit / o.p
      }
      const [x, y] = [cost(option), cost(champion)]
      if (x !== y) return x < y ? option : champion
      return option.p > champion.p ? option : champion
    })
    steps.push({
      cube: best.cube,
      mean: 1 / best.p,
      locks: 0,
      what: `升階 ${RANK_TEXT[a]} → ${RANK_TEXT[b]}（一顆 ${(best.p * 100).toFixed(2)}%）`,
    })
  }
  return steps
}

const RANK_TEXT: Record<PotentialRank, string> = {
  rare: '稀有',
  epic: '罕見',
  unique: '獨特',
  legendary: '傳說',
}

/** 「閃炫 5・恢復 11・結合 32」 */
export function cubeBreakdown(plan: CostPlan): string {
  return plan.byCube
    .map((entry) => `${entry.cube.name.replace('方塊', '')} ${Math.ceil(entry.mean)}`)
    .join('・')
}

// ── 親手點：真的抽一次 ──

function sampleFrom(lines: readonly PoolLine[], random: () => number): string {
  let r = random()
  for (const line of lines) {
    r -= line.p
    if (r <= 0) return line.text
  }
  return lines[lines.length - 1]?.text ?? ''
}

export interface RolledLine {
  text: string
  rank: PotentialRank
}

export function rollLines(
  positions: CubeSetup['positions'],
  random: () => number = Math.random,
): RolledLine[] {
  return positions.map((position) => {
    const same = !position.lower || random() < position.sameTier
    const source = same ? position.same : position.lower!
    return { text: sampleFrom(source.lines, random), rank: source.rank }
  })
}
