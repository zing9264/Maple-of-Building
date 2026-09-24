// 目標速查表：每個部位大家要的詞就那幾條，所以「什麼算達標」寫在這裡，不用玩家每次自己挑。
//
// 做法：把每一條詞換算成分數（傳說主屬 13% = 13 分），一件裝備的三條詞加起來就是它的分數。
// 目標不是「這三條詞」而是「至少幾分」—— 這樣才對得上玩家實際的妥協方式：
// 「13% 13% 10%」跟「13% 13% 7%全屬」都是 33 分上下，洗到哪一種都收，成本要算在一起。
//
// 為什麼用分數而不是逐條詞：
//   1. 玩家要的是「這件裝備值多少」，不是「重現這三條字」。同一階的裝備成本一樣。
//   2. 上位詞自動算進去 —— 要 10% 出 13% 也收，不用另外列。
//   3. 換算比例列在下面 KIND_SCORE，玩家可以改（規劃頁的價目表旁邊）。
//
// 分數怎麼來的（每一項都寫清楚，不要有來歷不明的係數）：
//   主屬 13%＝13 分     基準，一分就是「1% 主屬」
//   攻擊力 13%＝13 分   對應職業的魔攻／物攻，跟主屬% 幾乎等值
//   BOSS 40%＝13 分     使用者：「做武器時 魔攻% 約等於 B傷%」→ 40% B傷 ≈ 13% 魔攻
//   爆擊傷害 8%＝14 分  使用者給的手套順位：「8%爆傷 > 13 int%」→ 必須比 13 高
//   全屬性 10%＝10.5 分 使用者給的順位：「10 全屬% > 10 int%」→ 略高（副屬也吃到）
//   總傷害 13%＝13 分   跟攻擊力% 同量級
//   無視防禦 40%＝9 分  遞減，不是線性（已經有無視的人邊際效益更低），所以壓低
// 真要精算請用「規格效率表」——那一張是照這隻角色的戰鬥力公式算的，這裡是全服通用的粗尺。

import {
  CUBES,
  cubeById,
  cubeSetup,
  ESSENCE_PER_LOCK,
  LOCKS_PER_WEEK,
  lineValue,
  successChance,
  successSum,
  twKind,
  type CostPlan,
  rankUpSteps,
  type CostStep,
  type CubeId,
  type CubePrice,
  type CubeSetup,
} from './cube'
import type { PotentialRank, PotentialSlot } from '@/building/data/potentials'

/** 換算的角色設定：主屬與攻擊力用哪個字 */
export interface ScoreContext {
  /** INT、STR… */
  mainWord: string
  /** 魔法攻擊力／物理攻擊力 */
  attackWord: string
}

/** 每一種詞「每 1 點數值幾分」。沒列的種類＝0 分（雜項，不算達標） */
export const KIND_SCORE: Readonly<Record<string, number>> = {
  MAIN: 1, // 主屬 13% → 13
  'ALL%': 1.05, // 全屬 10% → 10.5（比 10% 主屬好一點）
  ATTACK: 1, // 攻擊力 13% → 13
  DMG: 1, // 總傷害 13% → 13
  CDMG: 1.75, // 爆擊傷害 8% → 14
  BOSS: 0.325, // BOSS 40% → 13
  IED: 0.225, // 無視 40% → 9
}

/** 這條詞算哪一種（回 null＝雜項） */
export function scoreKind(text: string, ctx: ScoreContext): keyof typeof KIND_SCORE | null {
  const kind = twKind(text)
  if (!kind) return null
  if (kind === `${ctx.mainWord}%`) return 'MAIN'
  if (kind === 'ALL%') return 'ALL%'
  if (kind === (ctx.attackWord === '魔法攻擊力' ? 'MATT%' : 'ATT%')) return 'ATTACK'
  if (kind === 'DMG') return 'DMG'
  if (kind === 'CDMG') return 'CDMG'
  if (kind.startsWith('BOSS#')) return 'BOSS'
  if (kind.startsWith('IED#')) return 'IED'
  return null
}

/** 一條詞幾分（雜項＝0） */
export function lineScore(text: string, ctx: ScoreContext): number {
  const kind = scoreKind(text, ctx)
  if (!kind) return 0
  // 0.5 分為單位收斂，免得出現 10.4999 這種看不懂的門檻
  return Math.round(lineValue(text) * KIND_SCORE[kind] * 2) / 2
}

/** 三條詞加起來幾分 */
export function scoreLines(lines: readonly string[], ctx: ScoreContext): number {
  return lines.reduce((sum, text) => sum + lineScore(text, ctx), 0)
}

// ── 速查表的一列 ──

export interface ScoreGoal {
  /** 至少幾分 */
  min: number
  /** 每一條詞值幾分（只列有分的；查表與算機率都靠這份，偵錯時一眼看得出誰算進去了） */
  scores: Readonly<Record<string, number>>
}

/** 這個部位、這一階，一顆方塊洗得出來的每一條詞值幾分 */
export function goalScores(setup: CubeSetup, ctx: ScoreContext): Record<string, number> {
  const out: Record<string, number> = {}
  for (const position of setup.positions)
    for (const p of [position.same, position.lower])
      for (const line of p?.lines ?? []) {
        const score = lineScore(line.text, ctx)
        if (score > 0) out[line.text] = score
      }
  return out
}

/**
 * 這個部位值得列進速查表的門檻：三條詞湊得出來的分數，由高到低。
 * 只留整數門檻（33.5 分的裝備照 33 分那一列算，寧可低估成本也不要高估）。
 */
export function thresholds(scores: Readonly<Record<string, number>>, rows = 3): number[] {
  const values = [...new Set(Object.values(scores))].sort((a, b) => b - a)
  const sums = new Set<number>()
  const walk = (left: number, from: number, sum: number): void => {
    if (left === 0) {
      if (sum > 0) sums.add(Math.floor(sum))
      return
    }
    // 少於三條也算（兩排 13/13 是一個大家會停手的門檻）
    if (sum > 0) sums.add(Math.floor(sum))
    for (let i = from; i < values.length; i++) walk(left - 1, i, sum + values[i])
  }
  walk(rows, 0, 0)
  return [...sums].sort((a, b) => b - a)
}

/**
 * 每個人都叫得出名字的那幾檔。只照分數對，所以同一個數字在不同部位可能不是同一回事 ——
 * 「三排爆傷 42」只有洗得到爆傷的部位（手套）才算，不然帽子的 42 分會被叫成爆傷。
 */
export const NAMED: ReadonlyArray<{
  min: number
  name: string
  note: string
  /** 只有池子裡有這種詞的部位才用這個名字 */
  needs?: string
}> = [
  { min: 39, name: '頂', note: '13/13/13 主屬' },
  { min: 36, name: '次頂', note: '13/13/10（10 可以是全屬）' },
  { min: 33, name: '次次頂', note: '13/10/10 或 13/13/7全屬' },
  { min: 26, name: '雙排', note: '13/13，第三排放生' },
  { min: 42, name: '三排爆傷', note: '手套 8%×3', needs: '爆擊傷害' },
  // 28 分（手套爆傷×2）刻意不給名字：門檻是「至少幾分」，13/13/10 的 36 分也算在 28 以上，
  // 叫它「雙排爆傷」會讓人以為那一列在算「剛好兩條爆傷」的機率。
]

/**
 * 附加潛能沒有「頂／次頂」這種全服通用的叫法，每個部位的數值也不一樣
 * （武器稀有 7%＋4%、防具稀有 5%＋3%），所以名字從池子自己推：
 * 最高分那一條＝一條、最高＋第二高＝基本（大家的附加基本盤就停在這裡）、再加一條＝三條。
 */
function additionalName(min: number, scores: Readonly<Record<string, number>>): string | null {
  const values = [...new Set(Object.values(scores))].sort((a, b) => b - a)
  const [first, second] = values
  if (first === undefined) return null
  if (second !== undefined && Math.floor(first + second + second) === min) return '三條'
  if (second !== undefined && Math.floor(first + second) === min) return '基本（兩條）'
  if (Math.floor(first) === min) return '一條'
  return null
}

export function nameOfThreshold(
  min: number,
  scores?: Readonly<Record<string, number>>,
  slot: PotentialSlot = 'main',
): string | null {
  if (slot === 'additional') return scores ? additionalName(min, scores) : null
  const has = (word: string) => Object.keys(scores ?? {}).some((text) => text.includes(word))
  return NAMED.find((n) => n.min === min && (!n.needs || has(n.needs)))?.name ?? null
}

/** 從職業的欄位推出要用哪個字（跟規格效率表同一份來源） */
export const scoreContextOf = (
  slots: { main?: string; attack?: string } | null | undefined,
): ScoreContext => ({
  mainWord: (slots?.main ?? 'str').toUpperCase(),
  attackWord: slots?.attack === 'magicPower' ? '魔法攻擊力' : '物理攻擊力',
})

/** 這件裝備的潛能達到哪一檔 */
export interface Achieved {
  /** 三條詞加起來幾分 */
  score: number
  /** 它對上速查表的哪一個門檻（＝要重現它至少要洗到幾分） */
  min: number
  /** 大家的叫法（次頂…）；沒有就 null */
  name: string | null
  /** 這個部位每一條詞值幾分 —— 算成本要用，也讓人看得出哪幾條算進去了 */
  scores: Record<string, number>
}

/**
 * 查表：這件裝備達到哪一檔。
 *
 * 取「它還達得到」的最高門檻 —— 也就是表裡不高於它分數的第一個門檻。刻意不用它自己的
 * 分數當門檻：37.5 分的裝備照 36 分那一檔算，寧可低估成本也不要算出一個沒人在追的目標。
 */
export function achieved(
  item: { part: string; name: string; level: number },
  rank: PotentialRank | null,
  slot: PotentialSlot,
  lines: readonly string[],
  ctx: ScoreContext,
): Achieved | null {
  if (!rank || !lines.length) return null
  const cube = CUBES.find((c) => c.slot === slot && !c.single)
  const setup = cube ? cubeSetup(cube, item, rank) : null
  if (!setup) return null
  const scores = goalScores(setup, ctx)
  const score = scoreLines(lines, ctx)
  if (score <= 0) return null
  const min = thresholds(scores).find((m) => m <= score) ?? Math.floor(score)
  return { score, min, name: nameOfThreshold(min, scores, slot), scores }
}

// ── 到這個門檻要花多少（最省的洗法）──
//
// 路線跟 costPlans 一樣，只是目標從「這三條詞」換成「至少幾分」：
//   A 只用一種方塊，三排一起洗
//   B 閃炫先洗出分最高的那一條、挑進第三排（第三排同階只有 15%，最難的擺那裡最省），
//     再用恢復方塊鎖住它、重骰第一、二排
//   C 不用閃炫：恢復方塊先不鎖，洗到第三排自己出那條再鎖
//   D B／C 的變化型：鎖著洗到第一排也夠強就收手，第二排改用結合方塊單獨補
// 鎖一次要 500 神祕的氣息、一週只有 4 次 —— 不花錢，花時間，所以 weeks 要一起看。

const makePlan = (label: string, steps: CostStep[], price: CubePrice): CostPlan | null => {
  if (!steps.length || steps.some((s) => !Number.isFinite(s.mean) || s.mean <= 0)) return null
  const byCube: CostPlan['byCube'] = []
  for (const step of steps) {
    const found = byCube.find((entry) => entry.cube.id === step.cube.id)
    if (found) found.mean += step.mean
    else byCube.push({ cube: step.cube, mean: step.mean, twd: null })
  }
  let twd: number | null = 0
  for (const entry of byCube) {
    const unit = price(entry.cube.id)
    entry.twd = unit === null ? null : Math.round(entry.mean * unit)
    twd = twd === null || unit === null ? null : twd + entry.mean * unit
  }
  const locks = steps.reduce((n, s) => n + s.locks, 0)
  return {
    label,
    steps,
    cubes: steps.reduce((n, s) => n + s.mean, 0),
    byCube,
    twd: twd === null ? null : Math.round(twd),
    locks,
    essence: Math.ceil(locks) * ESSENCE_PER_LOCK,
    weeks: Math.ceil(locks / LOCKS_PER_WEEK),
  }
}

/** 分數門檻版的成本路線。回傳照總價排序（沒價的排後面） */
export function scoreCostPlans(
  item: { part: string; name: string; level: number },
  rank: PotentialRank | null,
  slot: PotentialSlot,
  goal: ScoreGoal,
  price: CubePrice,
  /**
   * 現在是哪一階。比目標低就要先洗上去 —— 那一段常常比洗詞條貴得多
   * （珍貴附加從稀有爬到傳說期望 272 顆，洗詞只要幾顆）。
   * 不給＝當作已經在目標階（只問「重現這三條詞要多少」）。
   */
  from?: PotentialRank,
): CostPlan[] {
  if (!rank || goal.min <= 0) return []
  const climb = from ? rankUpSteps(slot, from, rank, price) : []
  // 中間有一階升不上去（例如那個孔位只有結合方塊）＝這條路走不通
  if (climb === null) return []
  const value = (text: string) => goal.scores[text] ?? 0
  const setupOf = (id: CubeId) => {
    const cube = cubeById(id)
    return cube.slot === slot ? cubeSetup(cube, item, rank) : null
  }
  const plans: CostPlan[] = []
  const add = (label: string, steps: CostStep[]) => {
    const plan = makePlan(label, [...climb, ...steps], price)
    if (plan) plans.push(plan)
  }

  // A 只用一種方塊
  for (const cube of CUBES) {
    if (cube.slot !== slot) continue
    const setup = setupOf(cube.id)
    if (!setup) continue
    if (cube.single) {
      // 結合方塊一顆只挑一條詞來洗（三條各 1/3），沒有「三排一起洗」這種用法
      continue
    }
    const p = successSum(setup.positions, { value, min: goal.min, keep: 3 })
    if (p > 0)
      add(`只用${cube.name}`, [
        { cube, mean: 1 / p, locks: 0, what: `三排一起洗到 ${goal.min} 分` },
      ])
  }

  const hexa = setupOf('hexa')
  const restore = setupOf('restore')
  const combine = setupOf('combine')
  if (!restore) return sortPlans(plans)

  // 要擺進第三排、然後鎖住的那一條：分最高的（剩下要補的最少）
  const best = Math.max(0, ...Object.values(goal.scores))
  if (!best) return sortPlans(plans)
  const pin = Object.entries(goal.scores)
    .filter(([, s]) => s === best)
    .map(([text]) => text)
  const pinLabel = pin.length === 1 ? pin[0] : `${best} 分的詞`
  // 收下所有「分數 ≥ best」的詞（同種類更高的自動算進去）
  const pinTarget = Object.entries(goal.scores)
    .filter(([, s]) => s >= best)
    .map(([text]) => text)

  const front = restore.positions.slice(0, 2)
  /** 鎖住第三排（已經 base 分）之後，前兩排補完的機率 */
  const pFront = successSum(front, { value, min: goal.min, keep: 2, base: best })

  // B 閃炫湊那一條 → 恢復鎖第三排
  if (hexa) {
    const one = successChance(hexa.positions, [pinTarget])
    if (one > 0) {
      const first: CostStep = {
        cube: hexa.cube,
        mean: 1 / one,
        locks: 0,
        what: `洗出「${pinLabel}」，挑進第三排`,
      }
      if (pFront > 0)
        add('閃炫湊一條 → 恢復鎖第三排', [
          first,
          {
            cube: restore.cube,
            mean: 1 / pFront,
            locks: 1 / pFront,
            what: '鎖住第三排，重骰第一、二排到湊滿分數',
          },
        ])
      for (const step of combineTail(restore, combine, goal, value, best, price))
        add(`閃炫湊一條 → 恢復鎖第三排 → 結合補第二排`, [first, ...step])
    }
  }

  // C 恢復自己骰出第三排 → 鎖第三排
  const third = successChance([restore.positions[2]], [pinTarget])
  if (third > 0) {
    const start: CostStep = {
      cube: restore.cube,
      mean: 1 / third,
      locks: 0,
      what: `不鎖，洗到第三排出「${pinLabel}」`,
    }
    if (pFront > 0)
      add('恢復骰出第三排 → 鎖第三排', [
        start,
        {
          cube: restore.cube,
          mean: 1 / pFront,
          locks: 1 / pFront,
          what: '鎖住第三排，重骰第一、二排到湊滿分數',
        },
      ])
    for (const step of combineTail(restore, combine, goal, value, best, price))
      add('恢復骰出第三排 → 鎖第三排 → 結合補第二排', [start, ...step])
  }

  return sortPlans(plans)
}

/**
 * 「鎖著第三排洗前兩排，洗到第一排夠強就收手，第二排改用結合單獨補」的那一段。
 *
 * 收手的門檻要算 —— 第一排要求越高，恢復方塊花得越多、結合花得越少。所以把每一個
 * 可能的門檻都算一次，挑總價最低的那一個。結合方塊一顆只有 1/3 機率挑到第二排，
 * 所以它那一段是 3/機率。
 */
function combineTail(
  restore: CubeSetup,
  combine: CubeSetup | null,
  goal: ScoreGoal,
  value: (text: string) => number,
  base: number,
  price: CubePrice,
): CostStep[][] {
  if (!combine) return []
  const row1 = restore.positions[0]
  const row2 = combine.positions[0]
  const steps = [...new Set(Object.values(goal.scores))].sort((a, b) => b - a)
  let best: { steps: CostStep[]; twd: number } | null = null
  for (const first of steps) {
    const need = goal.min - base - first
    if (need > Math.max(...steps)) continue // 第一排這麼低，結合再好也補不完
    const p1 = successSum([row1], { value, min: first, keep: 1 })
    const p2 = need <= 0 ? 1 : successSum([row2], { value, min: need, keep: 1 })
    if (!(p1 > 0) || !(p2 > 0)) continue
    const candidate: CostStep[] = [
      {
        cube: restore.cube,
        mean: 1 / p1,
        locks: 1 / p1,
        what: `鎖住第三排，洗到第一排有 ${first} 分就收手`,
      },
    ]
    if (need > 0)
      candidate.push({
        cube: combine.cube,
        mean: 3 / p2,
        locks: 0,
        what: `第二排單獨補到 ${need} 分（方塊挑中它的機率 1/3）`,
      })
    const plan = makePlan('', candidate, price)
    if (!plan || plan.twd === null) continue
    if (!best || plan.twd < best.twd) best = { steps: candidate, twd: plan.twd }
  }
  return best ? [best.steps] : []
}

/**
 * 氣息每週只有 2000（4 次），所以「最省」跟「這個月做得完的最省」常常是兩件事：
 * 帽子的頂裝最省是「恢復鎖 578 次」＝145 週。要給玩家看得懂的建議，兩個都要列。
 */
export const cheapestWithin = (plans: readonly CostPlan[], weeks: number): CostPlan | null =>
  plans.find((plan) => plan.weeks <= weeks) ?? null

const sortPlans = (plans: CostPlan[]): CostPlan[] =>
  plans.sort((a, b) =>
    a.twd !== null && b.twd !== null
      ? a.twd - b.twd
      : a.twd !== null
        ? -1
        : b.twd !== null
          ? 1
          : a.cubes - b.cubes,
  )
