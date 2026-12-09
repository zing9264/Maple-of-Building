// 極限屬性最佳配點。
//
// 做法：先把角色現在配的那 7 項（主屬、副屬、攻擊、傷害、BOSS、爆傷、無視）拿掉，
// 再在同樣的點數裡找「打 BOSS 實際傷害」最高的配法。
//
// 為什麼不是直接比戰鬥力：戰鬥力公式裡沒有無視防禦，只比戰鬥力的話永遠不會點無視。
// 所以分數是 戰鬥力 ×（1 − 王防禦 ×（1 − 無視））。
//
// 搜尋：戰鬥力 =（4×主屬＋副屬）× 攻擊 ×（1＋傷害＋BOSS）×（爆傷項）× 終傷，各組彼此相乘，
// 所以把 7 項分成 5 組（主副屬、攻擊、傷害＋BOSS、爆傷、無視），各組的倍率先量好，
// 再對點數做背包式的動態規劃 —— 相乘取對數就變相加，解是精確的。
// 戰鬥力有取整，最後再用真的公式做一輪「挪一級」的檢查，確認沒有更好的鄰居。
//
// 爆擊機率刻意不算：喝藥水就會補滿（玩家說的），點了等於浪費。

import type { HyperStatEntry } from '@/building/services/nexonApi'

export type HyperKey = 'main' | 'sub' | 'attack' | 'damage' | 'boss' | 'critDamage' | 'ignoreDefense'

export const HYPER_KEYS: readonly HyperKey[] = [
  'main',
  'sub',
  'attack',
  'damage',
  'boss',
  'critDamage',
  'ignoreDefense',
]

export const MAX_HYPER_LEVEL = 15

/** 升到第 n 級的累計點數（遊戲 API 的 stat_point 就是這個數字，實測對得上） */
export const HYPER_COST = [0, 1, 3, 7, 15, 25, 40, 60, 85, 115, 150, 200, 265, 345, 440, 550]

/** 每一項在第 n 級的數值 */
export function hyperValue(key: HyperKey, level: number): number {
  switch (key) {
    case 'main':
    case 'sub':
      return 30 * level
    case 'attack':
    case 'damage':
    case 'ignoreDefense':
      return 3 * level
    case 'boss':
      return level <= 5 ? 3 * level : 15 + 4 * (level - 5)
    case 'critDamage':
      return level
  }
}

/**
 * 角色等級能拿到的極限屬性總點數。140 級開始，每 10 級每級多 1 點（140~149 每級 3 點）。
 * 只在舊存檔沒有「剩餘點數」時拿來推算 —— 有 API 的數字就用 API 的。
 */
export function hyperPointsAtLevel(level: number): number {
  let total = 0
  for (let l = 140; l <= level; l++) total += Math.floor((l - 140) / 10) + 3
  return total
}

const norm = (text: string) => String(text ?? '').trim().toLowerCase()

/** 這一項在 API 裡的 stat_type（主副屬看職業） */
export function hyperType(key: HyperKey, slots: { main: string; sub: string }): string {
  switch (key) {
    case 'main':
      return slots.main.toUpperCase()
    case 'sub':
      return slots.sub.toUpperCase()
    case 'attack':
      return '攻擊力／魔力'
    case 'damage':
      return '傷害'
    case 'boss':
      return 'Boss傷害'
    case 'critDamage':
      return '爆擊傷害'
    case 'ignoreDefense':
      return '無視防禦率'
  }
}

export type HyperLevels = Record<HyperKey, number>

const zeroLevels = (): HyperLevels =>
  Object.fromEntries(HYPER_KEYS.map((k) => [k, 0])) as HyperLevels

const spentOf = (entry: HyperStatEntry): number => {
  const point = Number(entry.stat_point)
  if (Number.isFinite(point) && point > 0) return point
  return HYPER_COST[Math.min(MAX_HYPER_LEVEL, Math.max(0, Number(entry.stat_level) || 0))]
}

export interface HyperInput {
  /** 同步來的整份極限屬性（目前套用的那一組） */
  entries: readonly HyperStatEntry[]
  slots: { main: string; sub: string }
  /** 剩餘點數；舊存檔沒有就是 undefined */
  remain: number | undefined
  level: number
  /** 同一套裝備、換一組極限屬性之後的戰鬥力 */
  powerWith: (entries: readonly HyperStatEntry[]) => number
  /** 這一套裝備、**含現在配的極限屬性**的無視防禦（0~1） */
  ignoreDefense: number
  /** 王的防禦（3.8 ＝ 380%） */
  bossDefense: number
}

export interface HyperRow {
  key: HyperKey
  current: number
  best: number
}

export interface HyperPlan {
  rows: HyperRow[]
  /** 這 7 項能用的點數 */
  budget: number
  /** 剩餘點數從哪來：遊戲 API／依等級推算 */
  budgetFrom: 'api' | 'level'
  /** 7 項現在花掉的點數 */
  currentSpent: number
  /** 建議配法花掉的點數 */
  bestSpent: number
  /** 其他項目（經驗、HP、爆擊機率…）佔掉、保留不動的點數 */
  otherSpent: number
  current: { power: number; ignoreDefense: number; score: number }
  best: { power: number; ignoreDefense: number; score: number }
  /** 打王的實際傷害提升（倍率，0.0123 ＝ +1.23%） */
  gain: number
}

/** 把 7 項換成指定等級，其他項目原封不動 */
export function entriesWith(
  entries: readonly HyperStatEntry[],
  slots: { main: string; sub: string },
  levels: HyperLevels,
): HyperStatEntry[] {
  const managed = new Set(HYPER_KEYS.map((k) => norm(hyperType(k, slots))))
  const kept = entries.filter((e) => !managed.has(norm(e.stat_type)))
  const added = HYPER_KEYS.filter((k) => levels[k] > 0).map((k) => ({
    stat_type: hyperType(k, slots),
    stat_point: HYPER_COST[levels[k]],
    stat_level: levels[k],
    // hyperBaseline 只從文字取第一個數字
    stat_increase: String(hyperValue(k, levels[k])),
  }))
  return [...kept, ...added]
}

export function planHyper(input: HyperInput): HyperPlan {
  const { entries, slots } = input
  const managedTypes = new Map(HYPER_KEYS.map((k) => [norm(hyperType(k, slots)), k]))

  const current = zeroLevels()
  let currentSpent = 0
  let otherSpent = 0
  for (const entry of entries) {
    const key = managedTypes.get(norm(entry.stat_type))
    const level = Math.min(MAX_HYPER_LEVEL, Math.max(0, Number(entry.stat_level) || 0))
    if (key) {
      current[key] = level
      currentSpent += spentOf(entry)
    } else if (level > 0) otherSpent += spentOf(entry)
  }

  const budgetFrom = input.remain !== undefined ? 'api' : 'level'
  const budget =
    input.remain !== undefined
      ? currentSpent + input.remain
      : Math.max(currentSpent, hyperPointsAtLevel(input.level) - otherSpent)

  // 無視：拿掉現在的極限無視，剩下的是其他來源；換一個等級再疊回去
  const otherKeep = (1 - input.ignoreDefense) / (1 - hyperValue('ignoreDefense', current.ignoreDefense) / 100)
  const iedAt = (level: number) => 1 - otherKeep * (1 - hyperValue('ignoreDefense', level) / 100)
  const defFactor = (level: number) => Math.max(0, 1 - input.bossDefense * (1 - iedAt(level)))

  const powerAt = (levels: HyperLevels) => input.powerWith(entriesWith(entries, slots, levels))
  const scoreAt = (levels: HyperLevels) => powerAt(levels) * defFactor(levels.ignoreDefense)

  // ── 各組的倍率（對「7 項全 0」） ──
  const base = powerAt(zeroLevels())
  interface Option {
    levels: Partial<HyperLevels>
    cost: number
    log: number
  }
  const group = (keys: readonly HyperKey[], factor: (levels: Partial<HyperLevels>) => number) => {
    const options: Option[] = []
    const walk = (i: number, levels: Partial<HyperLevels>) => {
      if (i === keys.length) {
        const cost = keys.reduce((sum, k) => sum + HYPER_COST[levels[k]!], 0)
        if (cost > budget) return
        const f = factor(levels)
        options.push({ levels: { ...levels }, cost, log: f > 0 ? Math.log(f) : -1e9 })
        return
      }
      for (let lv = 0; lv <= MAX_HYPER_LEVEL; lv++) walk(i + 1, { ...levels, [keys[i]]: lv })
    }
    walk(0, {})
    return options
  }
  const viaPower = (levels: Partial<HyperLevels>) =>
    base > 0 ? powerAt({ ...zeroLevels(), ...levels }) / base : 0
  const def0 = defFactor(0)
  const groups = [
    group(['main', 'sub'], viaPower),
    group(['attack'], viaPower),
    group(['damage', 'boss'], viaPower),
    group(['critDamage'], viaPower),
    group(['ignoreDefense'], (l) =>
      def0 > 0 ? defFactor(l.ignoreDefense!) / def0 : defFactor(l.ignoreDefense!) > 0 ? 1e6 : 0,
    ),
  ]

  // ── 背包：dp[b] ＝ 用了 b 點的最佳對數倍率 ──
  let dp = new Float64Array(budget + 1).fill(-Infinity)
  dp[0] = 0
  const picks: Int16Array[] = []
  for (const options of groups) {
    const next = new Float64Array(budget + 1).fill(-Infinity)
    const pick = new Int16Array(budget + 1).fill(-1)
    for (let b = 0; b <= budget; b++) {
      if (dp[b] === -Infinity) continue
      options.forEach((opt, i) => {
        const nb = b + opt.cost
        if (nb > budget) return
        const v = dp[b] + opt.log
        if (v > next[nb]) {
          next[nb] = v
          pick[nb] = i
        }
      })
    }
    picks.push(pick)
    dp = next
  }
  let end = 0
  for (let b = 1; b <= budget; b++) if (dp[b] > dp[end]) end = b
  const best = zeroLevels()
  for (let g = groups.length - 1; g >= 0; g--) {
    const opt = groups[g][picks[g][end]]
    Object.assign(best, opt.levels)
    end -= opt.cost
  }

  // ── 用真的公式挪一級檢查（戰鬥力有取整，倍率拆組只是近似） ──
  const spent = (levels: HyperLevels) => HYPER_KEYS.reduce((s, k) => s + HYPER_COST[levels[k]], 0)
  let bestScore = scoreAt(best)
  for (let round = 0; round < 20; round++) {
    let improved = false
    for (const up of HYPER_KEYS) {
      for (const down of [null, ...HYPER_KEYS] as const) {
        if (down === up) continue
        const trial = { ...best }
        if (trial[up] >= MAX_HYPER_LEVEL) continue
        trial[up]++
        if (down) {
          if (trial[down] <= 0) continue
          trial[down]--
        }
        if (spent(trial) > budget) continue
        const s = scoreAt(trial)
        if (s > bestScore * (1 + 1e-12)) {
          Object.assign(best, trial)
          bestScore = s
          improved = true
        }
      }
    }
    if (!improved) break
  }

  const currentPower = powerAt(current)
  const bestPower = powerAt(best)
  const currentScore = currentPower * defFactor(current.ignoreDefense)
  return {
    rows: HYPER_KEYS.map((key) => ({ key, current: current[key], best: best[key] })),
    budget,
    budgetFrom,
    currentSpent,
    bestSpent: spent(best),
    otherSpent,
    current: {
      power: currentPower,
      ignoreDefense: iedAt(current.ignoreDefense),
      score: currentScore,
    },
    best: { power: bestPower, ignoreDefense: iedAt(best.ignoreDefense), score: bestScore },
    gain: currentScore > 0 ? bestScore / currentScore - 1 : 0,
  }
}
