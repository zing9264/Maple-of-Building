// 一件道具的三個價：自製期望、親手模擬、市價。規劃頁拿來排、製作台的花費卡拿來顯示。純函式。
//
// 單位一律台幣（1,000 台幣 : 250 億楓幣）。方塊預設只算顆數 —— 多半是活動送的、有期限、
// 不能存；價目表打開「用商城價折台幣」才算進台幣。
// 第一版的自製期望只算潛能（方塊）＋卷軸（有價的）；星力之後才算、星火不算成本。
//
// 潛能的算法是「查表」：先把這件裝備的三條詞換算成分數，去速查表找它達到的那一檔，
// 再算洗到那一檔最省要多少（src/app/core/targets.ts）。不是「重現這三條字要多少錢」——
// 玩家買的是「這一檔的裝備」，同一檔之間換來換去不該有價差。

import { cubeById, type CostPlan, type CubeId } from './cube'
import { achieved, scoreCostPlans, type Achieved, type ScoreContext } from './targets'
import type { PotentialSlot } from '@/building/data/potentials'
import { expectedHammers } from './hammer'
import type { AppItem } from './inventory'
import { recipeFromItem, type Recipe } from './recipe'
import { MESO_PER_TWD, scrollCost } from './scrolls'

export interface PriceSource {
  scrollMeso: (id: string) => number | null
  /** 算進花費的方塊價；null＝只列顆數（價目表的開關關著） */
  cubeTwd: (id: string) => number | null
  /** 方塊商城單價；挑最省的洗法一律用這個，不管上面那個開關 */
  cubeUnit: (id: string) => number | null
  /** 白金鎚子一支多少楓幣；沒填＝null（只列期望支數） */
  hammerMeso?: () => number | null
}

/** 一個潛能孔位（主潛能／附加潛能）的查表結果與最省洗法 */
export interface PotentialCost {
  slot: PotentialSlot
  label: string
  /** 達到哪一檔 */
  tier: Achieved
  /** 最省的洗法 */
  best: CostPlan
  /** 比過的每一條路線，最省的排前面 */
  routes: CostPlan[]
}

export interface SelfCost {
  /** 主潛能＋附加潛能各自的查表結果（沒洗的孔位不列） */
  layers: PotentialCost[]
  /** 這件裝備的主潛能達到哪一檔（查表的結果）；沒潛能＝null */
  tier: Achieved | null
  /** 主潛能：最省的洗法（可能是「閃炫→恢復鎖第三排」這種組合）；沒改潛能或洗不出來＝null */
  potential: CostPlan | null
  /** 主潛能比過的每一條路線，最省的排前面 */
  routes: CostPlan[]
  /** 方塊折台幣（打開開關、而且填了商城價才有） */
  cubeTwd: number | null
  scrollTwd: number
  /** 沒有價的卷軸張數 */
  unpricedScrolls: number
  /** 白金鎚子：開了幾格、期望幾支、折台幣（沒填價＝null，不算進合計） */
  hammer: { slots: number; mean: number; twd: number | null } | null
  /** 台幣合計（只加有價的部分） */
  twd: number
  /** 方塊還沒折台幣 —— 合計不含它，要讓人看得到 */
  cubesUncounted: boolean
}

export function selfCost(recipe: Recipe, prices: PriceSource, ctx: ScoreContext): SelfCost {
  // 兩個潛能孔位各查各的表：附加沒有鎖詞（珍貴附加直接蓋掉、恢復附加只能還原），
  // scoreCostPlans 會因為那個孔位沒有可鎖的方塊，自己只留「一直洗到中」那條路線。
  const layers: PotentialCost[] = []
  const slots: ReadonlyArray<{ slot: PotentialSlot; label: string; pick: Recipe['potential'] }> = [
    { slot: 'main', label: '主潛能', pick: recipe.potential },
    { slot: 'additional', label: '附加潛能', pick: recipe.additional },
  ]
  for (const { slot, label, pick } of slots) {
    const tier = achieved(recipe, pick.rank, slot, pick.lines, ctx)
    if (!tier) continue
    // 自製＝買一顆沒潛能的底自己洗，所以從**稀有**爬起：傳說裝之所以貴，貴在升階那一段
    const routes = scoreCostPlans(
      recipe,
      pick.rank,
      slot,
      tier,
      (id) => prices.cubeUnit(id),
      'rare',
    )
    const best = routes[0]
    if (best) layers.push({ slot, label, tier, best, routes })
  }
  const main = layers.find((l) => l.slot === 'main') ?? null
  // 開關關著、或有一種方塊沒有價：路線照樣用商城價比，但不算進花費
  const counted = layers.every((layer) =>
    layer.best.steps.every((step) => prices.cubeTwd(step.cube.id) !== null),
  )
  const cubeTwd =
    layers.length && counted ? layers.reduce((sum, layer) => sum + (layer.best.twd ?? 0), 0) : null
  const scrolls = scrollCost(recipe.scroll.picks, prices.scrollMeso)
  const scrollTwd = Math.round(scrolls.meso / MESO_PER_TWD)
  // 自製＝從沒敲過的白板做起，所以鎚子從 0 格算
  const hammerSlots = recipe.scroll.hammer ?? 0
  const hammerMean = expectedHammers(hammerSlots)
  const hammerUnit = prices.hammerMeso?.() ?? null
  const hammer = hammerSlots
    ? {
        slots: hammerSlots,
        mean: hammerMean,
        twd: hammerUnit === null ? null : Math.round((hammerMean * hammerUnit) / MESO_PER_TWD),
      }
    : null
  return {
    layers,
    tier: main?.tier ?? null,
    potential: main?.best ?? null,
    routes: main?.routes ?? [],
    cubeTwd,
    scrollTwd,
    unpricedScrolls: scrolls.unpriced,
    hammer,
    twd: scrollTwd + (cubeTwd ?? 0) + (hammer?.twd ?? 0),
    cubesUncounted: layers.length > 0 && cubeTwd === null,
  }
}

/**
 * 自製期望的「全部」：主潛能＋附加潛能＋卷軸＋白金鎚，方塊一律照商城單價折台幣。
 *
 * 跟 SelfCost.twd 不一樣 —— 那個要看「方塊折不折台幣」的開關（規劃頁排序用）。
 * 這個是給人看「真的全部自己做要多少」的，所以不管開關；有一種方塊沒有價＝null。
 *
 * 之前畫面上只加了主潛能，附加潛能那一筆（常常是最貴的）整個沒算進去。
 */
export function selfFullTwd(self: SelfCost): number | null {
  let cubes = 0
  for (const layer of self.layers) {
    if (layer.best.twd === null) return null
    cubes += layer.best.twd
  }
  return cubes + self.scrollTwd + (self.hammer?.twd ?? 0)
}

export interface SimCost {
  /** 方塊名 → 顆數 */
  cubes: Array<{ name: string; count: number }>
  essence: number
  twd: number | null
}

export function simCost(recipe: Recipe, prices: PriceSource): SimCost | null {
  const ledger = recipe.cubes
  if (!ledger) return null
  const cubes = Object.entries(ledger.spent)
    .filter(([, n]) => n > 0)
    .map(([id, count]) => ({ name: cubeById(id as CubeId)?.name ?? id, count, id }))
  if (!cubes.length && !ledger.essence) return null
  let twd: number | null = 0
  for (const cube of cubes) {
    const price = prices.cubeTwd(cube.id)
    if (price === null) twd = null
    else if (twd !== null) twd += cube.count * price
  }
  return {
    cubes: cubes.map(({ name, count }) => ({ name, count })),
    essence: ledger.essence,
    twd: twd === null ? null : Math.round(twd),
  }
}

/** 市價折台幣（楓幣以「億」記） */
export function marketTwd(price: AppItem['price']): number | null {
  if (!price?.amount) return null
  return price.unit === 'cash'
    ? price.amount
    : Math.round((price.amount * 100_000_000) / MESO_PER_TWD)
}

export type PriceChoice = 'self' | 'market'

export interface Valuation {
  self: SelfCost | null
  sim: SimCost | null
  market: number | null
  /** 規劃用哪個：預設取自製期望與市價裡便宜的 */
  choice: PriceChoice | null
  /** 拿來排的台幣；null＝沒價，不列入候選 */
  twd: number | null
  /** 還有沒算進台幣的方塊顆數（顯示用） */
  note: string
}

export function valuate(
  item: Pick<AppItem, 'recipe' | 'price'> & Partial<Pick<AppItem, 'api'>>,
  prices: PriceSource,
  ctx: ScoreContext,
  prefer?: PriceChoice,
): Valuation {
  // 配方只有製作台做出來的道具才有，但**同步來的、複製來的一樣算得出自製期望** ——
  // recipeFromItem 能把成品拆回各層（製作台的「修改這件」就是走這支）。
  // 不拆的話，物品欄裡那些遊戲 preset 的裝備會永遠沒有價、進不了候選名單。
  const recipe = item.recipe ?? (item.api ? recipeFromItem(item.api) : null)
  const self = recipe ? selfCost(recipe, prices, ctx) : null
  // 親手模擬是「在這個 app 裡實際點掉的方塊」，那只有自製的道具才有帳，不能拆出來
  const sim = item.recipe ? simCost(item.recipe, prices) : null
  const market = marketTwd(item.price)
  // 自製期望要「有東西算得出來」才算有價（有改潛能或用了有價的卷軸）
  const selfTwd = self && (self.twd > 0 || self.layers.length) ? self.twd : null
  let choice: PriceChoice | null = prefer ?? null
  if (choice === 'self' && selfTwd === null) choice = null
  if (choice === 'market' && market === null) choice = null
  if (!choice) {
    // 方塊沒折台幣時，自製的台幣只是卷軸錢 —— 跟市價比不公平，有市價就先用市價（可以手動改）
    if (selfTwd !== null && market !== null && self?.cubesUncounted) choice = 'market'
    else if (selfTwd !== null && market !== null) choice = selfTwd <= market ? 'self' : 'market'
    else if (selfTwd !== null) choice = 'self'
    else if (market !== null) choice = 'market'
  }
  const note =
    choice === 'self' && self?.cubesUncounted && self.layers.length
      ? `方塊共 ${Math.ceil(self.layers.reduce((n, layer) => n + layer.best.cubes, 0))} 顆（未折台幣）`
      : ''
  return {
    self,
    sim,
    market,
    choice,
    twd: choice === 'self' ? selfTwd : choice === 'market' ? market : null,
    note,
  }
}
