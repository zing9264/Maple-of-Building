// 升階要花多少：洗詞條跟升階是同一顆方塊的兩件事，少算升階那一段，建議會便宜十幾倍。
//
// 數字全部照台服官方（tmsCubeOdds.json 的 tierUp）：
//   珍貴附加  稀有→罕見 4.76%、罕見→獨特 1.96%、獨特→傳說 0.5%
//   閃炫      獨特→傳說 1.35%　　恢復  獨特→傳說 2.1%
import { describe, expect, it } from 'vitest'
import { CUBES, rankUpSteps, type CubeId } from '@/app/core/cube'
import { scoreCostPlans } from '@/app/core/targets'

/** 方塊單價（台幣）；照價目表的預設 */
const PRICE: Record<string, number> = {
  hexa: 54,
  restore: 50,
  combine: 120,
  additional: 57.3,
  restoreAdditional: 67.5,
}
const price = (id: CubeId) => PRICE[id] ?? null
const noPrice = () => null
const total = (steps: ReturnType<typeof rankUpSteps>) =>
  (steps ?? []).reduce((sum, step) => sum + step.mean, 0)

describe('一階一階爬', () => {
  it('附加從稀有到傳說要兩百多顆 —— 洗詞那段只要幾顆', () => {
    const steps = rankUpSteps('additional', 'rare', 'legendary', price)
    expect(steps).not.toBeNull()
    expect(steps).toHaveLength(3)
    expect(total(steps)).toBeCloseTo(1 / 0.0476 + 1 / 0.0196 + 1 / 0.005, 2)
  })

  it('已經在那一階（或更高）就不用爬', () => {
    expect(rankUpSteps('additional', 'legendary', 'legendary', price)).toEqual([])
    expect(rankUpSteps('main', 'legendary', 'unique', price)).toEqual([])
  })

  it('每一階各自挑最省的方塊：主潛能獨特→傳說用恢復（2.1%）不是閃炫（1.35%）', () => {
    const steps = rankUpSteps('main', 'unique', 'legendary', price)
    expect(steps).toHaveLength(1)
    expect(steps?.[0].cube.id).toBe('restore')
    expect(steps?.[0].mean).toBeCloseTo(1 / 0.021, 4)
  })

  it('沒有價也挑得出來 —— 挑機率最高的，顆數照樣列得出來', () => {
    const steps = rankUpSteps('main', 'unique', 'legendary', noPrice)
    expect(steps?.[0].cube.id).toBe('restore')
  })

  it('結合方塊不升階，所以不會被挑到', () => {
    const combine = CUBES.find((cube) => cube.id === 'combine')
    expect(combine).toBeTruthy()
    const steps = rankUpSteps('main', 'rare', 'legendary', price)
    expect(steps?.some((step) => step.cube.id === 'combine')).toBe(false)
  })
})

describe('接進成本路線', () => {
  const item = { part: '手套', name: '永恆法師手套', level: 200 }
  const goal = { min: 20, scores: { 'INT +13%': 13, 'INT +10%': 10, '爆擊傷害 +8%': 14 } }

  it('從稀有爬上來的比「已經在傳說」貴得多', () => {
    const asIs = scoreCostPlans(item, 'legendary', 'main', goal, price)[0]
    const climb = scoreCostPlans(item, 'legendary', 'main', goal, price, 'rare')[0]
    expect(asIs).toBeTruthy()
    expect(climb).toBeTruthy()
    expect(climb.cubes).toBeGreaterThan(asIs.cubes)
    // 差的就是升階那三階的期望顆數
    const up = total(rankUpSteps('main', 'rare', 'legendary', price))
    expect(climb.cubes - asIs.cubes).toBeCloseTo(up, 2)
    expect(climb.twd).toBeGreaterThan(asIs.twd ?? 0)
  })

  it('已經在傳說的話，給不給現在的階級都一樣', () => {
    const asIs = scoreCostPlans(item, 'legendary', 'main', goal, price)[0]
    const same = scoreCostPlans(item, 'legendary', 'main', goal, price, 'legendary')[0]
    expect(same.cubes).toBeCloseTo(asIs.cubes, 6)
  })
})
