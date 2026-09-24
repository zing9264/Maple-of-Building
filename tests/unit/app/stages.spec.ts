// 升級階段：每一軸的階梯、交叉出來的階段、效率前緣。
import { describe, expect, it } from 'vitest'
import type { Recipe } from '@/app/core/recipe'
import {
  frontier,
  linesForThreshold,
  potentialLadder,
  scrollLadder,
  stagesFor,
  starLadder,
  type Stage,
} from '@/app/core/stages'
import { goalScores } from '@/app/core/targets'
import { cubeById, cubeSetup } from '@/app/core/cube'

const MAGE = { mainWord: 'INT', attackWord: '魔法攻擊力' }
const prices = {
  cubeUnit: (id: string) => ({ hexa: 54, restore: 50, combine: 120 })[id] ?? null,
  scrollMeso: () => 1_000_000_000,
}

const hat = (over: Partial<Recipe> = {}): Recipe => ({
  name: '永恆法師帽',
  part: '帽子',
  level: 200,
  base: { int: 100 },
  scroll: { used: 0, total: 8, stats: {} },
  star: { count: 17, fixed: null },
  flame: { lines: [], manual: null, bossReward: false },
  potential: { rank: 'legendary', lines: ['INT +13%', 'INT +10%', 'INT +10%'] },
  additional: { rank: 'epic', lines: ['INT +5%', 'INT +3%'] },
  ...over,
})

describe('湊到門檻的那幾條詞', () => {
  const scores = goalScores(cubeSetup(cubeById('hexa'), hat(), 'legendary')!, MAGE)

  it('剛好過門檻、超過最少', () => {
    expect(linesForThreshold(scores, 39, MAGE)).toEqual(['INT +13%', 'INT +13%', 'INT +13%'])
    // 36 分：13+13+10，不會給 13+13+13
    expect(linesForThreshold(scores, 36, MAGE)).toEqual(['INT +13%', 'INT +13%', 'INT +10%'])
    expect(linesForThreshold(scores, 26, MAGE)).toEqual(['INT +13%', 'INT +13%'])
  })

  it('同分的詞優先挑主屬', () => {
    // 10 分那一檔有 INT +10% 與（10.5 分的）全屬 +10%，門檻 10 要挑 INT
    expect(linesForThreshold(scores, 10, MAGE)).toEqual(['INT +10%'])
  })

  it('湊不到就回空的', () => {
    expect(linesForThreshold(scores, 999, MAGE)).toEqual([])
  })
})

describe('潛能階梯', () => {
  it('只列比現在強的，照價錢排，而且有上限', () => {
    const steps = potentialLadder(hat(), 'main', MAGE, prices, 4)
    expect(steps.length).toBeGreaterThan(0)
    expect(steps.length).toBeLessThanOrEqual(4)
    // 現在是 33 分那一檔，所以列出來的都要更高
    for (const step of steps) expect(step.min).toBeGreaterThan(33)
    const twd = steps.map((s) => s.twd ?? Infinity)
    expect(twd).toEqual([...twd].sort((a, b) => a - b))
  })

  it('每一階都帶著具體的詞與最省的洗法', () => {
    for (const step of potentialLadder(hat(), 'main', MAGE, prices, 3)) {
      expect(step.lines.length).toBeGreaterThan(0)
      expect(step.plan?.byCube.length).toBeGreaterThan(0)
      expect(step.apply(hat()).potential.lines).toEqual(step.lines)
    }
  })

  it('附加潛能沒有鎖詞，所以不會有氣息', () => {
    const steps = potentialLadder(hat(), 'additional', MAGE, prices, 3)
    expect(steps.length).toBeGreaterThan(0)
    for (const step of steps) {
      expect(step.essence).toBe(0)
      expect(step.plan!.byCube.every((e) => e.cube.slot === 'additional')).toBe(true)
    }
  })
})

describe('星力階梯', () => {
  it('從現在的星一階一階往上，用券的最省組合', () => {
    const steps = starLadder(hat(), 5)
    expect(steps.map((s) => s.stars)).toEqual([18, 19, 20, 21, 22])
    for (const step of steps) expect(step.twd!).toBeGreaterThan(0)
    // 越多星越貴
    const twd = steps.map((s) => s.twd!)
    expect(twd).toEqual([...twd].sort((a, b) => a - b))
  })

  it('不會超過這個等級的星數上限（200 等是 30 星）', () => {
    const steps = starLadder(hat({ star: { count: 27, fixed: null } }), 5)
    expect(steps.every((s) => s.stars <= 30)).toBe(true)
    expect(steps.map((s) => s.stars)).toEqual([28, 29, 30])
  })

  it('每一階都比過「自己點」與「買星力券」，取便宜的', () => {
    for (const step of starLadder(hat(), 5)) {
      expect(step.routes.length).toBeGreaterThan(1)
      expect(step.route).toBe(step.routes[0])
      const priced = step.routes.filter((r) => r.twd !== null).map((r) => r.twd!)
      if (priced.length > 1) expect(priced[0]).toBeLessThanOrEqual(priced[1])
    }
  })

  it('18 星以上自己點一定會爆裝，算不出台幣 —— 不會默默當 0', () => {
    const steps = starLadder(hat({ star: { count: 20, fixed: null } }), 3)
    for (const step of steps) {
      const self = step.routes.find((r) => r.label === '自己點')!
      expect(self.copies!).toBeGreaterThan(0)
      expect(self.twd).toBeNull()
    }
  })
})

describe('強化卷階梯', () => {
  it('整件點同一種卷，期望成功數照成功率打折', () => {
    const steps = scrollLadder(hat(), MAGE, prices, 3)
    expect(steps.length).toBeGreaterThan(0)
    for (const step of steps) {
      expect(step.hits).toBe(Math.round(8 * step.scroll.rate))
      const applied = step.apply(hat())
      expect(applied.scroll.picks).toHaveLength(8)
      expect(applied.scroll.used).toBe(step.hits)
    }
  })

  it('已經點過卷的不再列（卷軸洗不掉）', () => {
    expect(scrollLadder(hat({ scroll: { used: 8, total: 8, stats: {} } }), MAGE, prices)).toEqual(
      [],
    )
  })
})

describe('交叉出來的階段', () => {
  const stages = stagesFor(hat(), MAGE, prices, {
    potentialTiers: 2,
    additionalTiers: 2,
    starSteps: 2,
    scrolls: 2,
  })

  it('包含只動一軸的，也包含全動的', () => {
    expect(stages.some((s) => s.steps.length === 1)).toBe(true)
    expect(stages.some((s) => s.steps.length === 4)).toBe(true)
  })

  it('沒有「全部不動」那一階', () => {
    expect(stages.every((s) => s.steps.length > 0)).toBe(true)
  })

  it('價錢是各軸加起來，氣息也是', () => {
    for (const stage of stages) {
      if (stage.twd === null) continue
      expect(stage.twd).toBe(stage.steps.reduce((sum, s) => sum + (s.twd ?? 0), 0))
      expect(stage.essence).toBe(stage.steps.reduce((n, s) => n + s.essence, 0))
    }
  })

  it('每一階都是一份可以直接拿去算戰鬥力的配方', () => {
    for (const stage of stages) {
      expect(stage.recipe.part).toBe('帽子')
      expect(stage.recipe.star.count).toBeGreaterThanOrEqual(17)
    }
  })
})

describe('哪幾層動得了是裝備的事', () => {
  const totem = (): Recipe => ({
    ...hat(),
    name: '輪迴碑石',
    part: '圖騰',
    scroll: { used: 0, total: 0, stats: {} },
    star: { count: 0, fixed: null },
    potential: { rank: null, lines: [] },
    additional: { rank: null, lines: [] },
  })

  it('圖騰衝不了星，也沒有卷軸 —— 不會冒出「5 星」這種做不到的階段', () => {
    const stages = stagesFor(totem(), MAGE, prices)
    expect(stages.every((stage) => !stage.steps.some((step) => step.label.includes('星')))).toBe(
      true,
    )
  })

  it('特殊戒指（規範、永續）打王才有，完全不進建議', () => {
    const ring = (): Recipe => ({
      ...hat(),
      name: '永續戒指',
      part: '戒指',
      level: 110,
      specialRing: 4,
      scroll: { used: 0, total: 0, stats: {} },
      star: { count: 0, fixed: null },
      potential: { rank: null, lines: [] },
      additional: { rank: null, lines: [] },
    })
    expect(stagesFor(ring(), MAGE, prices)).toEqual([])
    // 認的是 API 的 special_ring_level，不是名字：同樣的名字拿掉旗標就不會被這條規則擋。
    // （擋不擋得住是另一回事 —— 「永續戒指」這個名字在觀察統計裡本來就是 0 潛能 0 星，
    //   所以還是會被統計擋掉。這裡只驗旗標這條規則本身。）
    const plain = { ...ring(), name: '統計裡沒有的戒指', specialRing: undefined }
    expect(stagesFor(plain, MAGE, prices).length).toBeGreaterThan(0)
  })

  it('照的是製作台那份規則，不是另一份名單', () => {
    // 帽子什麼都能動，所以四軸都有
    const labels = stagesFor(hat(), MAGE, prices).flatMap((s) => s.steps.map((x) => x.label))
    expect(labels.some((l) => l.includes('星'))).toBe(true)
    expect(labels.some((l) => l.startsWith('潛能'))).toBe(true)
    expect(labels.some((l) => l.startsWith('附加'))).toBe(true)
  })
})

describe('效率前緣', () => {
  const mk = (twd: number | null, power: number): Stage =>
    ({ key: `${twd}/${power}`, twd, power }) as unknown as Stage
  const twdOf = (s: Stage) => s.twd
  const powerOf = (s: Stage) => (s as unknown as { power: number }).power

  it('更貴又沒比較強的不留', () => {
    const kept = frontier([mk(100, 10), mk(200, 9), mk(300, 12)], twdOf, powerOf).kept
    expect(kept.map(twdOf)).toEqual([100, 300])
  })

  it('同價取強的', () => {
    const kept = frontier([mk(100, 10), mk(100, 20)], twdOf, powerOf).kept
    expect(kept.map(powerOf)).toEqual([20])
  })

  it('沒有價的另外列，不跟有價的比', () => {
    const out = frontier([mk(100, 10), mk(null, 99)], twdOf, powerOf)
    expect(out.kept.map(twdOf)).toEqual([100])
    expect(out.unpriced).toHaveLength(1)
  })
})
