// 升級階段：一件裝備從現在往上還能走到哪裡，每一階各要花多少。純函式。
//
// 一件裝備 ＝ 基底 × 主潛能檔 × 附加潛能檔 × 星數 × 強化卷（星火這一版不算）。
// 推薦規劃器不再等玩家自己把裝備做出來 —— 每一格先把所有階段都算出來，再只留**效率前緣**：
// 同樣的錢裡最強的、同樣的強度裡最便宜的。被壓過去的階段不會出現在建議裡。
//
// 這裡只做「階段是什麼、花多少」。「這一階有多強」要把整套裝備湊起來算戰鬥力，那是畫面
// 那一層的事（套裝件數會變，所以一定要整套一起算）—— frontier() 收一個算戰鬥力的函式。
//
// 每一軸都一定有「不動」那一階（花 0 元），所以交叉出來的組合包含「只衝星不洗詞」這種。

import { MESO_PER_TWD, scrollCost, scrollEffect, scrollsFor, type ScrollDef } from './scrolls'
import { blockedReason } from './scrolls'
import { layerRules, withStars, type Recipe } from './recipe'
import { maxStarFor, type NumericOption } from '@/building/core/starforce'
import { starRoutes, type StarRoute } from './starCost'
import {
  achieved,
  goalScores,
  nameOfThreshold,
  scoreCostPlans,
  thresholds,
  type ScoreContext,
} from './targets'
import { CUBES, cubeSetup, type CostPlan, type CubeId } from './cube'
import { POTENTIAL_RANKS, type PotentialRank, type PotentialSlot } from '@/building/data/potentials'

export interface StagePrices {
  /** 方塊商城單價（台幣／顆） */
  cubeUnit: (id: CubeId) => number | null
  /** 卷軸價（楓幣） */
  scrollMeso: (id: string) => number | null
  /** 白板基底的市價（楓幣）—— 衝星爆裝要賠的就是它；沒填＝null */
  baseMeso?: (name: string) => number | null
}

/**
 * 一階是哪一種升級。畫面照這個分頁（星力歸星力、洗詞歸洗詞）——
 * 玩家在想「這個月要衝星還是洗詞」，不是在想「這一格還能怎樣」。
 */
export type StepKind = 'potential' | 'additional' | 'star' | 'scroll' | 'flame'

/** 一軸上的一階 */
export interface Step {
  /** 這一階在畫面上叫什麼 */
  label: string
  /** 哪一種升級（「不動」那一階沒有） */
  kind?: StepKind
  /** 花多少台幣；null＝有東西沒有價（會列進 missing） */
  twd: number | null
  /** 沒有價的東西（畫面要說出來，不要默默當 0） */
  missing: string[]
  /** 鎖詞用掉的氣息與週數 */
  essence: number
  weeks: number
  /** 怎麼套用到配方上 */
  apply: (recipe: Recipe) => Recipe
  /** 這一階是「不動」 */
  none?: boolean
}

// ── 潛能：查速查表，一檔一階 ──

/**
 * 湊到這個門檻最「剛好」的幾條詞。
 *
 * 門檻是分數，但要算戰鬥力就得有具體的詞，所以挑一組**總分剛好過門檻、超過最少**的組合。
 * 挑超過最少的那組，是為了不要憑空給玩家一件比他要的還強的裝備去估價。
 */
export function linesForThreshold(
  scores: Readonly<Record<string, number>>,
  min: number,
  ctx: ScoreContext,
  rows = 3,
): string[] {
  // 同分的詞挑一條代表：優先主屬、其次攻擊力，再不然照字面排第一個（穩定）
  const byValue = new Map<number, string[]>()
  for (const [text, value] of Object.entries(scores))
    byValue.set(value, [...(byValue.get(value) ?? []), text])
  const rank = (text: string) =>
    text.startsWith(ctx.mainWord) ? 0 : text.startsWith(ctx.attackWord) ? 1 : 2
  const pick = (value: number) =>
    [...(byValue.get(value) ?? [])].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))[0]
  const values = [...byValue.keys()].sort((a, b) => b - a)

  let best: { total: number; values: number[] } | null = null
  const walk = (left: number, from: number, total: number, picked: number[]): void => {
    if (total >= min) {
      if (
        !best ||
        total < best.total ||
        (total === best.total && picked.length < best.values.length)
      )
        best = { total, values: [...picked] }
      return
    }
    if (left === 0) return
    for (let i = from; i < values.length; i++) {
      picked.push(values[i])
      walk(left - 1, i, total + values[i], picked)
      picked.pop()
    }
  }
  walk(rows, 0, 0, [])
  return best ? (best as { values: number[] }).values.map(pick).filter(Boolean) : []
}

export interface PotentialStep extends Step {
  slot: PotentialSlot
  rank: PotentialRank
  min: number
  lines: string[]
  plan: CostPlan | null
}

/**
 * 一個潛能孔位的階梯：從現在這件往上，每一個值得停的門檻各一階。
 * 只列比現在強的（分數更高，或同分但階級更高）。
 */
export function potentialLadder(
  recipe: Recipe,
  slot: PotentialSlot,
  ctx: ScoreContext,
  prices: StagePrices,
  limit = 4,
): PotentialStep[] {
  const pick = slot === 'main' ? recipe.potential : recipe.additional
  const now = achieved(recipe, pick.rank, slot, pick.lines, ctx)
  const probe = CUBES.find((c) => c.slot === slot && !c.single)
  if (!probe) return []
  const steps: PotentialStep[] = []
  // 現在這一階。沒有潛能的從稀有算起 —— 第一顆方塊洗下去就是稀有
  const fromRank = pick.rank ?? 'rare'
  const fromIndex = POTENTIAL_RANKS.indexOf(fromRank)

  for (const rank of POTENTIAL_RANKS) {
    if (rank === 'rare') continue // 特殊階沒人在追
    // 階級只會往上、不會掉下來：傳說的裝備再怎麼洗都是傳說，
    // 所以「獨特階的 14 分」對它根本不是一個選項，列出來只會用假的便宜價洗版。
    if (POTENTIAL_RANKS.indexOf(rank) < fromIndex) continue
    const setup = cubeSetup(probe, recipe, rank)
    if (!setup) continue
    const scores = goalScores(setup, ctx)
    if (!Object.keys(scores).length) continue
    // 比現在弱或一樣的不列 —— 比的是分數不是階級：一件傳說 33 分的帽子，
    // 洗出一個罕見 18 分不叫升級，哪怕那是另一個階級。
    const above = thresholds(scores)
      .filter((min) => !now || min > now.min)
      .sort((a, b) => a - b)
    // 算成本是整段裡最貴的一步（每個門檻都要跑一次精確機率），所以**先挑階再算**：
    // 從「小升級」到「頂」均勻取幾階，而不是把三、四十個門檻全算一遍再丟掉。
    for (const min of spread(above, limit)) {
      // 從這件**現在**的階級往上爬。沒有潛能的就從稀有開始（第一顆方塊洗下去就是稀有）
      const plans = scoreCostPlans(recipe, rank, slot, { min, scores }, prices.cubeUnit, fromRank)
      const plan = plans[0]
      if (!plan) continue
      const lines = linesForThreshold(scores, min, ctx)
      if (!lines.length) continue
      const missing = plan.byCube.filter((e) => e.twd === null).map((e) => e.cube.name)
      steps.push({
        kind: slot === 'main' ? 'potential' : 'additional',
        slot,
        rank,
        min,
        lines,
        plan,
        label: `${slot === 'main' ? '潛能' : '附加'} ${min} 分${nameOfThreshold(min, scores, slot) ? `（${nameOfThreshold(min, scores, slot)}）` : ''}${rank !== fromRank ? `・升到${RANK_WORD[rank]}` : ''}`,
        twd: missing.length ? null : plan.twd,
        missing,
        essence: plan.essence,
        weeks: plan.weeks,
        apply: (r) => ({ ...r, [slot === 'main' ? 'potential' : 'additional']: { rank, lines } }),
      })
    }
  }
  // 便宜的排前面（太細的門檻對規劃沒有意義，上面已經挑過階了）
  steps.sort((a, b) => (a.twd ?? Infinity) - (b.twd ?? Infinity) || a.min - b.min)
  return steps.slice(0, limit)
}

/** 標籤上的階級字（「潛能 39 分・升到傳說」） */
const RANK_WORD: Record<PotentialRank, string> = {
  rare: '稀有',
  epic: '罕見',
  unique: '獨特',
  legendary: '傳說',
}

/** 從一串（已排序的）值裡均勻取 n 個，頭尾一定留 —— 階梯要從小升級一路到頂 */
function spread<T>(list: readonly T[], n: number): T[] {
  if (list.length <= n) return [...list]
  if (n <= 1) return list.length ? [list[list.length - 1]] : []
  const out: T[] = []
  for (let i = 0; i < n; i++) out.push(list[Math.round((i * (list.length - 1)) / (n - 1))])
  return [...new Set(out)]
}

// ── 星力：用星力券，DP 取最便宜的券組合 ──

export interface StarStep extends Step {
  stars: number
  /** 便宜的那條路線（自己點 or 買券） */
  route: StarRoute
  /** 比過的兩條都留著，畫面可以展開看 */
  routes: StarRoute[]
}

/**
 * 星數階梯。每一階都同時算「自己點」與「買星力券」，取便宜的那一條。
 * 18★ 以上自己點一定會爆裝、要賠一樣的裝備，那種算不出台幣 —— 會自動落到買券那邊。
 */
export function starLadder(recipe: Recipe, upTo = 5, prices?: StagePrices): StarStep[] {
  const from = recipe.star.count
  const max = maxStarFor(recipe.level)
  const basePrice = prices?.baseMeso?.(recipe.name) ?? null
  const steps: StarStep[] = []
  for (let stars = from + 1; stars <= Math.min(max, from + upTo); stars++) {
    const routes = starRoutes(recipe.level, from, stars, basePrice)
    const route = routes[0]
    if (!route) continue
    steps.push({
      kind: 'star',
      stars,
      route,
      routes,
      label: `${stars} 星（${route.label}）`,
      twd: route.twd,
      missing: route.twd === null ? [`${recipe.name}（基底市價沒填，爆裝賠多少算不出來）`] : [],
      essence: 0,
      weeks: 0,
      apply: (r) => withStars(r, stars),
    })
  }
  return steps
}

// ── 強化卷：整件點同一種 ──

export interface ScrollStep extends Step {
  scroll: ScrollDef
  /** 期望成功幾格（60% 的卷，8 格只會成功 5 格左右） */
  hits: number
}

/** 這一層加了什麼：一種卷軸點滿所有格子（期望成功數 × 一張的效果） */
function scrollLayer(scroll: ScrollDef, slots: number): { stats: NumericOption; hits: number } {
  const hits = Math.round(slots * scroll.rate)
  const one = scrollEffect(scroll)
  const stats: NumericOption = {}
  for (const [key, value] of Object.entries(one) as Array<[keyof NumericOption, number]>)
    stats[key] = value * hits
  return { stats, hits }
}

export function scrollLadder(
  recipe: Recipe,
  ctx: ScoreContext,
  prices: StagePrices,
  limit = 3,
): ScrollStep[] {
  const slots = recipe.scroll.total
  if (!slots || recipe.scroll.used > 0) return [] // 已經點過的不重點（卷軸不能洗掉）
  const kind = ctx.attackWord === '魔法攻擊力' ? 'magic' : 'attack'
  const steps: ScrollStep[] = []
  for (const scroll of scrollsFor(recipe.part, kind)) {
    if (blockedReason(scroll, recipe.level)) continue
    const { stats, hits } = scrollLayer(scroll, slots)
    if (!hits) continue
    const picks = Array.from({ length: slots }, () => ({ id: scroll.id }))
    const cost = scrollCost(picks, prices.scrollMeso)
    steps.push({
      kind: 'scroll',
      scroll,
      hits,
      label: `${scroll.name} ×${slots}`,
      twd: cost.unpriced ? null : Math.round(cost.meso / MESO_PER_TWD),
      missing: cost.unpriced ? [scroll.name] : [],
      essence: 0,
      weeks: 0,
      apply: (r) => ({ ...r, scroll: { ...r.scroll, used: hits, stats, picks } }),
    })
  }
  steps.sort((a, b) => (a.twd ?? Infinity) - (b.twd ?? Infinity))
  return steps.slice(0, limit)
}

/** 這一階是不是洗潛能（要花方塊的那種） */
export const isPotentialStep = (step: Step): step is PotentialStep => 'plan' in step

// ── 交叉出所有階段 ──

export interface Stage {
  /** 穩定的識別字串（同一組軸永遠同一個 key） */
  key: string
  recipe: Recipe
  /** 走了哪幾軸（沒動的軸不列） */
  steps: Step[]
  /** 台幣合計；null＝有東西沒有價 */
  twd: number | null
  missing: string[]
  essence: number
  weeks: number
}

/** 一個階段用掉哪幾種方塊（兩個潛能孔位加起來，看耗量要看這個，不是總顆數） */
export function stageCubes(stage: Stage): Array<{ name: string; count: number }> {
  const out: Record<string, number> = {}
  for (const step of stage.steps) {
    if (!isPotentialStep(step) || !step.plan) continue
    for (const entry of step.plan.byCube)
      out[entry.cube.name] = (out[entry.cube.name] ?? 0) + Math.ceil(entry.mean)
  }
  return Object.entries(out).map(([name, count]) => ({ name, count }))
}

export interface StageLimits {
  potentialTiers?: number
  additionalTiers?: number
  starSteps?: number
  scrolls?: number
}

/**
 * 一格的所有階段（各軸的交叉）。
 *
 * 預設上限 4×3×5×3 ＝ 最多 240 種（含「不動」），一格一格算得動。上限不是為了省效能而已 ——
 * 門檻切太細的階段對規劃沒有意義（差 1 分的兩階會擠在前緣上互相干擾）。
 */
export function stagesFor(
  recipe: Recipe,
  ctx: ScoreContext,
  prices: StagePrices,
  limits: StageLimits = {},
): Stage[] {
  const none: Step = {
    label: '不動',
    twd: 0,
    missing: [],
    essence: 0,
    weeks: 0,
    apply: (r) => r,
    none: true,
  }
  // 哪幾層動得了是**這件裝備**的事，不是全域設定 —— 圖騰、勳章、胸章衝不了星，
  // 創世／命運武器的卷軸與星力出廠就鎖死。這份規則製作台已經有了，直接用同一份。
  const rules = layerRules(recipe)
  const axes: Step[][] = [
    [
      none,
      ...(rules.potential === 'edit'
        ? potentialLadder(recipe, 'main', ctx, prices, limits.potentialTiers ?? 4)
        : []),
    ],
    [
      none,
      ...(rules.additional === 'edit'
        ? potentialLadder(recipe, 'additional', ctx, prices, limits.additionalTiers ?? 3)
        : []),
    ],
    [none, ...(rules.star === 'edit' ? starLadder(recipe, limits.starSteps ?? 5, prices) : [])],
    [
      none,
      ...(rules.scroll === 'edit' ? scrollLadder(recipe, ctx, prices, limits.scrolls ?? 3) : []),
    ],
  ]

  const out: Stage[] = []
  const walk = (i: number, picked: Step[]): void => {
    if (i === axes.length) {
      const steps = picked.filter((s) => !s.none)
      if (!steps.length) return // 全部不動＝就是現在這件，不算一個階段
      const missing = steps.flatMap((s) => s.missing)
      const twd = steps.some((s) => s.twd === null)
        ? null
        : steps.reduce((sum, s) => sum + (s.twd ?? 0), 0)
      out.push({
        key: steps.map((s) => s.label).join('｜'),
        recipe: steps.reduce((r, step) => step.apply(r), recipe),
        steps,
        twd,
        missing: [...new Set(missing)],
        essence: steps.reduce((n, s) => n + s.essence, 0),
        weeks: steps.reduce((n, s) => n + s.weeks, 0),
      })
      return
    }
    for (const step of axes[i]) walk(i + 1, [...picked, step])
  }
  walk(0, [])
  return out
}

/**
 * 效率前緣：同樣的錢裡最強的、同樣的強度裡最便宜的。
 *
 * 照價錢由低到高走一遍，只留「比目前看過的都還強」的那幾階 —— 被壓過去的階段
 * （更貴而且沒有比較強）連列都不列，那才是「推薦」該有的樣子。
 * 沒有價的階段（缺價格）一律留著，另外標出來讓玩家去補價。
 */
export function frontier<T>(
  stages: readonly T[],
  twdOf: (stage: T) => number | null,
  powerOf: (stage: T) => number | null,
): { kept: T[]; unpriced: T[] } {
  const priced: Array<{ stage: T; twd: number; power: number }> = []
  const unpriced: T[] = []
  for (const stage of stages) {
    const twd = twdOf(stage)
    const power = powerOf(stage)
    if (power === null) continue
    if (twd === null) unpriced.push(stage)
    else priced.push({ stage, twd, power })
  }
  priced.sort((a, b) => a.twd - b.twd || b.power - a.power)
  const kept: T[] = []
  let best = -Infinity
  for (const entry of priced) {
    if (entry.power <= best) continue
    best = entry.power
    kept.push(entry.stage)
  }
  return { kept, unpriced }
}

/**
 * 兩段式的前緣：先估、再精算。
 *
 * 為什麼不直接全部精算：一格的組合有好幾百種，每一種都要把**整套裝備**重算一次戰鬥力
 * （套裝件數會變，不能只算這一件），全身跑下來是幾千次 —— 實測要 6 秒，規劃頁會卡住。
 *
 * 所以先精算「只動一軸」的那十幾階（它們本來就在組合裡），拿到每一軸自己值多少戰鬥力，
 * 再用相加去**估**多軸組合的強度。相加是低估或高估都有可能（%詞與固定值會互相放大），
 * 所以估算只拿來**剪枝**：估出來的前緣才進第二輪精算，最後的排名一律用精算值。
 */
export function frontierFast<T>(
  stages: readonly T[],
  opts: {
    twdOf: (stage: T) => number | null
    /** 這一階動了哪幾軸（用 label 當 key） */
    stepsOf: (stage: T) => readonly { label: string }[]
    /** 精算：把整套裝備湊起來算戰鬥力 */
    powerOf: (stage: T) => number | null
    /** 沒動任何一軸時的戰鬥力 */
    base: number
    /**
     * 第二輪最多精算幾階。一次精算＝整套裝備重算一次戰鬥力（約 2ms），全身跑下來就是
     * 這一頁卡不卡的關鍵。估出來的前緣通常有幾十階，從便宜到貴均勻取這麼多階就夠用了。
     */
    maxExact?: number
  },
): { kept: T[]; unpriced: T[]; exact: Map<T, number>; evaluated: number } {
  const exact = new Map<T, number>()
  const measure = (stage: T): number | null => {
    const known = exact.get(stage)
    if (known !== undefined) return known
    const power = opts.powerOf(stage)
    if (power !== null) exact.set(stage, power)
    return power
  }

  // 第一輪：只動一軸的，全部精算 —— 順便得到每一軸值多少
  const delta = new Map<string, number>()
  for (const stage of stages) {
    const steps = opts.stepsOf(stage)
    if (steps.length !== 1) continue
    const power = measure(stage)
    if (power !== null) delta.set(steps[0].label, power - opts.base)
  }

  // 估：各軸的差值相加
  const estimate = (stage: T): number | null => {
    const known = exact.get(stage)
    if (known !== undefined) return known
    let sum = opts.base
    for (const step of opts.stepsOf(stage)) {
      const d = delta.get(step.label)
      if (d === undefined) return null // 這一軸沒量到，剪不了，留給第二輪
      sum += d
    }
    return sum
  }

  // 用估值挑出前緣（含所有單軸的，它們已經是精算值）
  const rough = frontier(stages, opts.twdOf, estimate)
  // 第二輪：只對估出來的前緣精算，而且限量 —— 從便宜到貴均勻取
  const shortlist = spread(rough.kept, opts.maxExact ?? 12)
  const kept = frontier(shortlist, opts.twdOf, measure)
  return {
    kept: kept.kept,
    unpriced: rough.unpriced,
    exact,
    evaluated: exact.size,
  }
}
