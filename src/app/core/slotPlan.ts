// 一格的所有選項：升級現在這件、或換一個更好的基底從頭做。純函式（戰鬥力交給外面算）。
//
// 為什麼要有「換底」這個選項：很多裝備不是一路升上去的，到某個程度就得整件換掉 ——
// 航海師(Lv160) 換永恆(Lv250)。而**換底的那一刻，投在舊那件上的潛能與星力全部歸零**。
// 所以如果只列「現在這件再 +1 星」，規劃器會一直叫玩家把錢丟進遲早要丟掉的裝備裡。
//
// 把「換底」也當成一個候選丟進同一個比價池，這件事就自己解決了：
// 換底貴但提升大，小升級便宜但提升小 —— 讓「每元提升多少」去分勝負，而不是我們寫死規則。
//
// ⚠️ Lv160 以上的潛能數值是一樣的（都是主屬 13%／全屬 10%）。換底換到的是**底子數值、
//    星力級距、套裝件數**，不是更好的潛能。這一點會直接影響「值不值得換」，別搞錯。

import type { JobCategory } from '@/building/core/starforce'
import { basesFor } from './bases'
import { recipeFromBase, type ItemBase, type Recipe } from './recipe'
import { stagesFor, type Stage, type StageLimits, type StagePrices } from './stages'
import type { ScoreContext } from './targets'
import { MESO_PER_TWD } from './scrolls'

/** 一格的一個選項：做在哪一件上、做到什麼程度、花多少 */
export interface SlotOption {
  /** 穩定的識別字串 */
  key: string
  slot: string
  /** 這個選項做在哪一件上 */
  itemName: string
  /** 要先換一件新的基底（舊那件上的投資會全部丟掉） */
  replaces: boolean
  /** 換底本身要花多少（白板基底的市價折台幣）；不換底＝0，沒定價＝null */
  baseTwd: number | null
  stage: Stage
  /** 合計：換底的錢 ＋ 這一階的錢 */
  twd: number | null
  /** 沒有價的東西 */
  missing: string[]
  /** 這件裝備的配方（換底的話是新基底的） */
  recipe: Recipe
}

export interface SlotPlanInput {
  slot: string
  /** 現在穿的那件 */
  current: Recipe
  job: JobCategory
  ctx: ScoreContext
  prices: StagePrices
  /** 白板基底的市價（楓幣）；沒填＝null */
  baseMeso: (name: string) => number | null
  limits?: StageLimits
  /** 終點基底的名字；不給就自動挑（同職業、這一格、等級最高的那件） */
  destination?: string | null
}

/**
 * 這一格的終點基底：同職業、放得進這一格、等級比現在高的那幾件裡最高的那一件。
 * 沒有更高的就回 null（＝這一格已經在終點了，不用換底）。
 */
export function destinationBase(
  slot: string,
  job: JobCategory,
  currentLevel: number,
  name?: string | null,
): ItemBase | null {
  const list = basesFor({ slot, job, minLevel: currentLevel + 1 })
  if (name) return list.find((base) => base.name === name) ?? null
  return list[0] ?? null
}

/**
 * 一格的所有選項。
 *
 * 兩組：現在這件往上升、換到終點基底再做。換底那組的價錢要含**白板基底的市價** ——
 * 沒填的話那一組算不出台幣（不會默默當 0，不然換底會看起來免錢）。
 */
export function slotOptions(input: SlotPlanInput): {
  options: SlotOption[]
  destination: ItemBase | null
} {
  const { slot, current, ctx, prices, limits } = input
  const options: SlotOption[] = []

  // 1. 現在這件往上
  for (const stage of stagesFor(current, ctx, prices, limits)) {
    options.push({
      key: `now|${slot}|${stage.key}`,
      slot,
      itemName: current.name,
      replaces: false,
      baseTwd: 0,
      stage,
      twd: stage.twd,
      missing: stage.missing,
      recipe: stage.recipe,
    })
  }

  // 2. 換到終點基底（白板，從零做起）
  const destination = destinationBase(slot, input.job, current.level, input.destination)
  if (destination && destination.name !== current.name) {
    const fresh = recipeFromBase(destination)
    const meso = input.baseMeso(destination.name)
    const baseTwd = meso === null ? null : Math.round(meso / MESO_PER_TWD)
    // 白板本身也是一個選項（什麼都不做就換上去）
    const all: Array<Stage | null> = [null, ...stagesFor(fresh, ctx, prices, limits)]
    for (const stage of all) {
      const stageTwd = stage ? stage.twd : 0
      options.push({
        key: `swap|${slot}|${stage?.key ?? '白板'}`,
        slot,
        itemName: destination.name,
        replaces: true,
        baseTwd,
        stage: stage ?? blankStage(fresh),
        twd: baseTwd === null || stageTwd === null ? null : baseTwd + stageTwd,
        missing: [
          ...(baseTwd === null ? [`${destination.name}（白板市價沒填）`] : []),
          ...(stage?.missing ?? []),
        ],
        recipe: stage?.recipe ?? fresh,
      })
    }
  }

  return { options, destination }
}

/** 「什麼都不做，直接換上白板」也是一個選項 —— 底子本身就可能比舊那件強 */
const blankStage = (recipe: Recipe): Stage => ({
  key: '白板',
  recipe,
  steps: [],
  twd: 0,
  missing: [],
  essence: 0,
  weeks: 0,
})
