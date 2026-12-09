import { describe, expect, it } from 'vitest'
import type { HyperStatEntry } from '@/building/services/nexonApi'
import { hyperBaseline } from '@/building/core/baseline'
import {
  HYPER_COST,
  HYPER_KEYS,
  entriesWith,
  hyperPointsAtLevel,
  hyperValue,
  planHyper,
  type HyperLevels,
} from '@/app/core/hyper'

// 實際同步回來的極限屬性（2026-12-08，蕾媞），stat_point 是累計點數
const SYNCED: HyperStatEntry[] = [
  { stat_type: 'INT', stat_point: 25, stat_level: 5, stat_increase: '增加智力 150' },
  { stat_type: 'LUK', stat_point: 7, stat_level: 3, stat_increase: '增加幸運 90' },
  { stat_type: '爆擊傷害', stat_point: 200, stat_level: 11, stat_increase: '爆擊傷害11%增加' },
  { stat_type: '無視防禦率', stat_point: 345, stat_level: 13, stat_increase: '無視防禦率增加 39%' },
  { stat_type: '傷害', stat_point: 265, stat_level: 12, stat_increase: '提高傷害 36% ' },
  {
    stat_type: 'Boss傷害',
    stat_point: 440,
    stat_level: 14,
    stat_increase: '攻擊Boss怪物時，傷害增加 51%',
  },
  { stat_type: '攻擊力／魔力', stat_point: 60, stat_level: 7, stat_increase: '增加攻擊力與魔力21' },
  { stat_type: '獲得經驗值', stat_point: 3, stat_level: 2, stat_increase: '獲得經驗值提高1.0%' },
]
const SLOTS = { main: 'int', sub: 'luk' }

describe('極限屬性表', () => {
  it('累計點數跟 API 的 stat_point 對得上', () => {
    for (const e of SYNCED.slice(0, 7)) expect(HYPER_COST[e.stat_level]).toBe(e.stat_point)
  })

  it('每一級的數值跟 API 的文字對得上', () => {
    expect(hyperValue('main', 5)).toBe(150)
    expect(hyperValue('sub', 3)).toBe(90)
    expect(hyperValue('critDamage', 11)).toBe(11)
    expect(hyperValue('ignoreDefense', 13)).toBe(39)
    expect(hyperValue('damage', 12)).toBe(36)
    expect(hyperValue('boss', 14)).toBe(51)
    expect(hyperValue('attack', 7)).toBe(21)
  })

  it('140 級開始每級 3 點，每 10 級多 1 點', () => {
    expect(hyperPointsAtLevel(139)).toBe(0)
    expect(hyperPointsAtLevel(140)).toBe(3)
    expect(hyperPointsAtLevel(150)).toBe(3 * 10 + 4)
  })

  it('換等級時只動 7 項，其他項目原封不動；數值能被基準讀回來', () => {
    const levels = Object.fromEntries(HYPER_KEYS.map((k) => [k, 0])) as HyperLevels
    levels.main = 4
    levels.boss = 6
    const next = entriesWith(SYNCED, SLOTS, levels)
    expect(next.find((e) => e.stat_type === '獲得經驗值')).toBeTruthy()
    const source = hyperBaseline(next)
    expect(source.noApply.int).toBe(120)
    expect(source.percent.bossDamage).toBe(19)
    expect(source.percent.damage).toBeUndefined()
    expect(source.unrecognized).toEqual([])
  })
})

describe('planHyper', () => {
  // 假的戰鬥力：跟真的公式一樣是幾組相乘
  const fakePower = (entries: readonly HyperStatEntry[]) => {
    const s = hyperBaseline(entries)
    const main = 20000 + (s.noApply.int ?? 0)
    const sub = 4000 + (s.noApply.luk ?? 0)
    const atk = 3000 + (s.flat.magicPower ?? 0) * 2.5
    const dmg = 3 + ((s.percent.damage ?? 0) + (s.percent.bossDamage ?? 0)) / 100
    const crit = 1.35 + (s.percent.critDamage ?? 0) / 100
    return Math.floor(((4 * main + sub) * atk * dmg * crit) / 100)
  }
  const input = (remain: number) => ({
    entries: [] as HyperStatEntry[],
    slots: SLOTS,
    remain,
    level: 200,
    powerWith: fakePower,
    ignoreDefense: 0.9,
    bossDefense: 3.8,
  })

  it('跟暴力窮舉一樣好', () => {
    const budget = 60
    const plan = planHyper(input(budget))
    expect(plan.budget).toBe(budget)
    expect(plan.bestSpent).toBeLessThanOrEqual(budget)

    const keep = 0.1
    const score = (lv: HyperLevels) =>
      fakePower(entriesWith([], SLOTS, lv)) *
      Math.max(0, 1 - 3.8 * keep * (1 - hyperValue('ignoreDefense', lv.ignoreDefense) / 100))
    let best = 0
    const maxLv = HYPER_COST.findIndex((c) => c > budget)
    const walk = (i: number, lv: HyperLevels, cost: number) => {
      if (i === HYPER_KEYS.length) {
        best = Math.max(best, score(lv))
        return
      }
      for (let l = 0; l < maxLv; l++) {
        const c = cost + HYPER_COST[l]
        if (c > budget) break
        walk(i + 1, { ...lv, [HYPER_KEYS[i]]: l }, c)
      }
    }
    walk(0, {} as HyperLevels, 0)
    expect(plan.best.score).toBeCloseTo(best, 6)
  })

  it('沒有剩餘點數的舊存檔：依等級推算，扣掉其他項目', () => {
    const plan = planHyper({ ...input(0), entries: SYNCED, remain: undefined, level: 280 })
    expect(plan.budgetFrom).toBe('level')
    expect(plan.otherSpent).toBe(3)
    expect(plan.currentSpent).toBe(1342)
    expect(plan.budget).toBe(hyperPointsAtLevel(280) - 3)
  })
})
