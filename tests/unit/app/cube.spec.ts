import { describe, expect, it } from 'vitest'
import {
  cubeById,
  cubeSetup,
  expectation,
  planCube,
  pool,
  rollLines,
  successChance,
} from '@/app/core/cube'

const hat = { part: '帽子', name: '永恆法師帽', level: 250 }

describe('池子', () => {
  it('傳說帽子的池子加起來是 1，而且主屬 % 都對得上韓服資料', () => {
    const p = pool('hexa', 'hat', 250, 'legendary', 'main')!
    expect(p.lines.reduce((s, l) => s + l.p, 0)).toBeCloseTo(1, 6)
    const int = p.lines.find((l) => l.text === 'INT +13%')!
    expect(int.p).toBeGreaterThan(0.05)
    expect(p.extra).not.toContain('INT +13%')
  })
})

describe('成功機率', () => {
  const setup = cubeSetup(cubeById('restore'), hat, 'legendary')!

  it('韓服資料的第 2、3 排同階機率是 20%／5%', () => {
    expect(setup.positions.map((p) => p.sameTier)).toEqual([
      1,
      expect.closeTo(0.2, 2),
      expect.closeTo(0.05, 2),
    ])
  })

  it('沒有目標＝一定成功；目標比排數多＝不可能', () => {
    expect(successChance(setup.positions, [])).toBe(1)
    expect(successChance(setup.positions.slice(0, 1), [['INT +13%'], ['INT +13%']])).toBe(0)
  })

  it('一條 INT% 的機率介於「只看第一排」與「三排都同階」之間', () => {
    const int = pool('hexa', 'hat', 250, 'legendary', 'main')!.lines.find(
      (l) => l.text === 'INT +13%',
    )!.p
    const p = successChance(setup.positions, [['INT +13%']])
    expect(p).toBeGreaterThan(int)
    expect(p).toBeLessThan(1 - (1 - int) ** 3)
  })

  it('接受低一階的詞，機率只會變大', () => {
    const strict = successChance(setup.positions, [['INT +13%'], ['INT +13%']])
    const loose = successChance(setup.positions, [['INT +13%'], ['INT +13%', 'INT +10%']])
    expect(loose).toBeGreaterThan(strict)
  })

  it('閃炫 6 挑 3 比一次三排容易', () => {
    const hexa = cubeSetup(cubeById('hexa'), hat, 'legendary')!
    const targets = [['INT +13%'], ['INT +13%', 'INT +10%']]
    expect(successChance(hexa.positions, targets)).toBeGreaterThan(
      successChance(setup.positions, targets),
    )
  })

  it('恢復方塊：第一排已經是目標就鎖住，只重骰兩排', () => {
    const restore = cubeSetup(cubeById('restore'), hat, 'legendary')!
    const plan = planCube(
      restore,
      ['INT +13%', 'MaxHP +10%', 'DEX +10%'],
      [['INT +13%'], ['INT +10%']],
    )
    expect(plan.locked).toBe('INT +13%')
    expect(plan.rolls).toBe(2)
    expect(plan.expectation!.mean).toBeGreaterThan(1)
  })
})

describe('結合方塊', () => {
  const combine = cubeSetup(cubeById('combine'), hat, 'legendary')!

  it('三條都是同階 15%', () => {
    expect(combine.positions.map((p) => p.sameTier)).toEqual([0.15, 0.15, 0.15])
  })

  it('已經有的目標不用洗；方塊隨機挑一條，缺兩條＝兩段相加', () => {
    const one = planCube(
      combine,
      ['INT +13%', 'INT +13%', 'DEX +10%'],
      [['INT +13%'], ['INT +13%'], ['INT +13%']],
    )
    const two = planCube(
      combine,
      ['INT +13%', 'DEX +10%', 'DEX +10%'],
      [['INT +13%'], ['INT +13%'], ['INT +13%']],
    )
    // 缺一條：3/q；缺兩條：3/(2q) + 3/q —— 方塊隨機挑一條，挑中要洗的機率是 k/3
    expect(two.expectation!.mean).toBeCloseTo(one.expectation!.mean * 1.5, 6)
    expect(planCube(combine, ['INT +13%'], [['INT +13%']]).expectation!.mean).toBe(1)
  })
})

describe('期望值', () => {
  it('幾何分布：平均 1/p、中位數、最壞 10%', () => {
    const e = expectation(0.1)!
    expect(e.mean).toBeCloseTo(10)
    expect(e.median).toBe(7)
    expect(e.p90).toBe(22)
    expect(expectation(0)).toBeNull()
  })
})

describe('親手點', () => {
  it('抽出來的詞都在池子裡，排數對', () => {
    const setup = cubeSetup(cubeById('hexa'), hat, 'legendary')!
    let seed = 1
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const lines = rollLines(setup.positions, random)
    expect(lines).toHaveLength(6)
    const all = new Set([
      ...setup.positions[0].same.lines.map((l) => l.text),
      ...setup.positions[0].lower!.lines.map((l) => l.text),
    ])
    for (const line of lines) expect(all.has(line.text)).toBe(true)
    expect(lines[0].rank).toBe('legendary')
  })
})
