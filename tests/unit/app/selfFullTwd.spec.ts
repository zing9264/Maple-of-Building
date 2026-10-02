// 自製期望要把「主潛能＋附加潛能＋卷軸＋白金鎚」全部加起來。
// 之前畫面只加了主潛能，附加那一筆（常常是最貴的）整個漏掉。
import { describe, expect, it } from 'vitest'
import { selfCost, selfFullTwd } from '@/app/core/valuation'
import type { Recipe } from '@/app/core/recipe'

const ctx = { mainWord: 'INT', attackWord: '魔法攻擊力' } as Parameters<typeof selfCost>[2]
const PRICE: Record<string, number> = {
  hexa: 54,
  restore: 50,
  combine: 120,
  additional: 57.3,
  restoreAdditional: 67.5,
}
const recipe = (additional: boolean): Recipe => ({
  name: '永恆法師手套',
  part: '手套',
  level: 250,
  base: {},
  scroll: { used: 0, total: 8, stats: {}, hammer: 2 },
  star: { count: 0, fixed: null },
  flame: { lines: [], manual: null, bossReward: false },
  potential: { rank: 'legendary', lines: ['INT +13%', 'INT +10%', 'INT +10%'] },
  additional: additional
    ? { rank: 'legendary', lines: ['INT +8%', 'INT +6%', 'INT +6%'] }
    : { rank: null, lines: [] },
})
const prices = {
  scrollMeso: () => null,
  cubeTwd: () => null, // 開關關著：規劃頁的 twd 不含方塊
  cubeUnit: (id: string) => PRICE[id] ?? null,
  hammerMeso: () => 250_000_000,
}

describe('selfFullTwd', () => {
  it('附加潛能有算進去：加了附加的比沒加的貴，差的就是附加那一筆', () => {
    const main = selfCost(recipe(false), prices, ctx)
    const both = selfCost(recipe(true), prices, ctx)
    expect(both.layers.map((layer) => layer.slot)).toEqual(['main', 'additional'])
    const extra = both.layers[1].best.twd ?? 0
    expect(extra).toBeGreaterThan(0)
    expect(selfFullTwd(both)).toBe((selfFullTwd(main) ?? 0) + extra)
  })

  it('不看「方塊折台幣」的開關，而且含白金鎚', () => {
    const both = selfCost(recipe(true), prices, ctx)
    expect(both.cubesUncounted).toBe(true)
    const cubes = both.layers.reduce((n, layer) => n + (layer.best.twd ?? 0), 0)
    expect(selfFullTwd(both)).toBe(cubes + both.scrollTwd + (both.hammer?.twd ?? 0))
    expect(both.hammer?.twd).toBeGreaterThan(0)
  })

  it('有一種方塊沒有價就是 null，不要當成 0', () => {
    const noAdd = {
      ...prices,
      cubeUnit: (id: string) => (id.includes('dditional') ? null : PRICE[id]),
    }
    expect(selfFullTwd(selfCost(recipe(true), noAdd, ctx))).toBeNull()
  })
})
