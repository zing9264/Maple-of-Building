// 目標速查表：換算分數、門檻、成本路線。
import { describe, expect, it } from 'vitest'
import { cubeById, cubeSetup } from '@/app/core/cube'
import {
  goalScores,
  lineScore,
  nameOfThreshold,
  scoreCostPlans,
  scoreLines,
  thresholds,
} from '@/app/core/targets'

const MAGE = { mainWord: 'INT', attackWord: '魔法攻擊力' }
const WARRIOR = { mainWord: 'STR', attackWord: '物理攻擊力' }
const hat = { part: '帽子', name: '永恆法師帽', level: 200 }
const gloves = { part: '手套', name: '永恆法師手套', level: 200 }
const price = (id: string) => ({ hexa: 54, restore: 50, combine: 120 })[id] ?? null

describe('一條詞幾分', () => {
  it('主屬 13% 是基準 13 分；別人的主屬不算分', () => {
    expect(lineScore('INT +13%', MAGE)).toBe(13)
    expect(lineScore('STR +13%', MAGE)).toBe(0)
    expect(lineScore('STR +13%', WARRIOR)).toBe(13)
  })

  it('照使用者給的順位：8%爆傷 > 13 主屬 > 10 全屬 > 10 主屬 > 7 全屬', () => {
    const ladder = ['爆擊傷害 +8%', 'INT +13%', '全屬性 +10%', 'INT +10%', '全屬性 +7%']
    const scores = ladder.map((t) => lineScore(t, MAGE))
    expect(scores).toEqual([...scores].sort((a, b) => b - a))
    expect(new Set(scores).size).toBe(ladder.length)
  })

  it('魔攻% 約等於 BOSS 傷害%：13% 魔攻 ≈ 40% BOSS', () => {
    expect(lineScore('魔法攻擊力 +13%', MAGE)).toBe(13)
    expect(lineScore('攻擊BOSS怪物時傷害增加 +40%', MAGE)).toBe(13)
    // 物攻對法師不算分
    expect(lineScore('物理攻擊力 +13%', MAGE)).toBe(0)
  })

  it('雜項一律 0 分', () => {
    for (const text of [
      '最大HP +13%',
      '道具掉落率 +20%',
      '楓幣獲得量 +20%',
      '可以使用<實用的進階祝福>技能',
      '被擊中時有10%機率無視40%傷害',
    ])
      expect(lineScore(text, MAGE)).toBe(0)
  })

  it('三條加起來＝文章的門檻：39／36／33', () => {
    expect(scoreLines(['INT +13%', 'INT +13%', 'INT +13%'], MAGE)).toBe(39)
    expect(scoreLines(['INT +13%', 'INT +13%', 'INT +10%'], MAGE)).toBe(36)
    expect(scoreLines(['INT +13%', 'INT +10%', 'INT +10%'], MAGE)).toBe(33)
    // 13/13/7全屬 也在 33 以上，所以兩種妥協都吃同一列
    expect(scoreLines(['INT +13%', 'INT +13%', '全屬性 +7%'], MAGE)).toBeGreaterThanOrEqual(33)
  })
})

describe('門檻表', () => {
  const setup = cubeSetup(cubeById('hexa'), hat, 'legendary')!
  const scores = goalScores(setup, MAGE)

  it('帽子的詞只有主屬與全屬算分', () => {
    expect(Object.keys(scores).sort()).toEqual(
      ['INT +10%', 'INT +13%', '全屬性 +7%', '全屬性 +10%'].sort(),
    )
  })

  it('湊得出 39／36／33／26，而且叫得出名字', () => {
    const list = thresholds(scores)
    for (const min of [39, 36, 33, 26]) expect(list).toContain(min)
    expect(nameOfThreshold(39)).toBe('頂')
    expect(nameOfThreshold(36)).toBe('次頂')
    expect(nameOfThreshold(33)).toBe('次次頂')
    expect(nameOfThreshold(26)).toBe('雙排')
    expect(nameOfThreshold(37)).toBeNull()
  })

  it('由高到低排，最高的就是三條最強的', () => {
    const list = thresholds(scores)
    expect(list[0]).toBe(39)
    expect(list).toEqual([...list].sort((a, b) => b - a))
  })

  it('手套多一條爆傷，所以門檻更高（三排爆傷 42）', () => {
    const g = goalScores(cubeSetup(cubeById('hexa'), gloves, 'legendary')!, MAGE)
    expect(g['爆擊傷害 +8%']).toBe(14)
    expect(thresholds(g)[0]).toBe(42)
    // 爆傷的名字只給洗得到爆傷的部位：帽子也湊得出 42 分，但那不是「三排爆傷」
    expect(nameOfThreshold(42, g)).toBe('三排爆傷')
    expect(nameOfThreshold(42, scores)).toBeNull()
  })
})

describe('到這個門檻要花多少', () => {
  const setup = cubeSetup(cubeById('hexa'), hat, 'legendary')!
  const scores = goalScores(setup, MAGE)
  const plans = (min: number) => scoreCostPlans(hat, 'legendary', 'main', { min, scores }, price)

  it('每條路線都列出各種方塊的耗量與氣息', () => {
    const list = plans(36)
    expect(list.length).toBeGreaterThan(1)
    for (const plan of list) {
      expect(plan.byCube.length).toBeGreaterThan(0)
      expect(plan.cubes).toBeGreaterThan(0)
      expect(plan.essence).toBe(Math.ceil(plan.locks) * 500)
      expect(plan.weeks).toBe(Math.ceil(plan.locks / 4))
      // 顆數總和要跟分項對得上
      const sum = plan.byCube.reduce((n, e) => n + e.mean, 0)
      expect(sum).toBeCloseTo(plan.cubes, 6)
    }
  })

  it('照總價由便宜排到貴', () => {
    const list = plans(36).map((p) => p.twd!)
    expect(list).toEqual([...list].sort((a, b) => a - b))
  })

  it('門檻越高越貴', () => {
    const best = (min: number) => plans(min)[0].twd!
    expect(best(39)).toBeGreaterThan(best(36))
    expect(best(36)).toBeGreaterThan(best(33))
    expect(best(33)).toBeGreaterThan(best(26))
  })

  it('「閃炫湊一條 → 恢復鎖第三排」比只用閃炫便宜（頂裝）', () => {
    const list = plans(39)
    const only = list.find((p) => p.label === '只用閃炫方塊')!
    const lock = list.find((p) => p.label === '閃炫湊一條 → 恢復鎖第三排')!
    expect(lock.twd!).toBeLessThan(only.twd!)
  })

  it('沒有價格的方塊不參加比價，但照樣列顆數', () => {
    const list = scoreCostPlans(hat, 'legendary', 'main', { min: 36, scores }, () => null)
    expect(list.length).toBeGreaterThan(0)
    expect(list.every((p) => p.twd === null)).toBe(true)
  })

  it('目標湊不出來就回空的（門檻超過三條最強的）', () => {
    expect(plans(999)).toEqual([])
  })
})
