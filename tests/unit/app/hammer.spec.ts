// 白金鎚子：多開卷軸格。支數照機率算期望 —— 敲滿五格不是 5 支，是 73 支。
import { describe, expect, it } from 'vitest'
import { HAMMER_MAX, HAMMER_ODDS, expectedHammers, nextHammerOdds } from '@/app/core/hammer'
import { buildItem, recipeFromItem } from '@/app/core/recipe'
import { BASES } from '@/app/core/bases'
import { selfCost } from '@/app/core/valuation'
import { MESO_PER_TWD } from '@/app/core/scrolls'

describe('期望支數', () => {
  it('每一格是 1 / 成功率，一格一格加', () => {
    expect(expectedHammers(0)).toBe(0)
    expect(expectedHammers(1)).toBeCloseTo(1 / 0.6, 6)
    expect(expectedHammers(2)).toBeCloseTo(1 / 0.6 + 1 / 0.3, 6)
    expect(expectedHammers(HAMMER_MAX)).toBeCloseTo(73, 6)
  })

  it('已經敲過的不重算：從 3 格到 5 格只算後面兩格', () => {
    expect(expectedHammers(5, 3)).toBeCloseTo(1 / 0.05 + 1 / 0.025, 6)
  })

  it('超過五格當五格、負的當零', () => {
    expect(expectedHammers(9)).toBeCloseTo(73, 6)
    expect(expectedHammers(-2)).toBe(0)
  })

  it('下一格的成功率；敲滿之後沒有下一格', () => {
    expect(nextHammerOdds(0)).toBe(HAMMER_ODDS[0])
    expect(nextHammerOdds(4)).toBe(0.025)
    expect(nextHammerOdds(5)).toBeNull()
  })
})

describe('配方 ⇄ 成品', () => {
  const base = BASES.find((b) => b.name === '永恆法師手套')!
  const item = buildItem(
    {
      name: base.name,
      part: base.part,
      level: base.level,
      base: {},
      scroll: { used: 0, total: 10, stats: {}, hammer: 3 },
      star: { count: 0, fixed: null },
      flame: { lines: [], manual: null, bossReward: false },
      potential: { rank: null, lines: [] },
      additional: { rank: null, lines: [] },
    },
    'magician',
  )

  it('寫成遊戲的格式：加開幾格就是負幾', () => {
    expect(item.scroll_resilience_count).toBe('-3')
    expect(item.scroll_upgradeable_count).toBe('10')
  })

  it('recipeFromItem 拆回來還是 3 格', () => {
    const back = recipeFromItem(item)
    expect(back.scroll.hammer).toBe(3)
    expect(back.scroll.total).toBe(10)
  })

  it('花費：有價就折台幣算進合計，沒價只列支數', () => {
    const recipe = recipeFromItem(item)
    const ctx = { mainWord: 'INT', attackWord: '魔法攻擊力' } as Parameters<typeof selfCost>[2]
    const none = { scrollMeso: () => null, cubeTwd: () => null, cubeUnit: () => null }
    const free = selfCost(recipe, none, ctx)
    expect(free.hammer?.mean).toBeCloseTo(expectedHammers(3), 6)
    expect(free.hammer?.twd).toBeNull()
    expect(free.twd).toBe(0)

    const unit = 200_000_000 // 一支 2 億
    const paid = selfCost(recipe, { ...none, hammerMeso: () => unit }, ctx)
    expect(paid.hammer?.twd).toBe(Math.round((expectedHammers(3) * unit) / MESO_PER_TWD))
    expect(paid.twd).toBe(paid.hammer?.twd)
  })
})
