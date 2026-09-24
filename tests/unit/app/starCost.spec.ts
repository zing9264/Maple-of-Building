// 衝星的期望費用：自己點的閉式解、防爆、爆裝賠裝備、跟買券比價。
import { describe, expect, it } from 'vitest'
import { selfStarPlan, starRoutes } from '@/app/core/starCost'
import { oddsAt, restoreCost, starCost, STAR_ODDS } from '@/app/data/tmsStarforce'

describe('官方表', () => {
  it('每一階的成功＋破壞＋維持 = 100%', () => {
    for (const row of STAR_ODDS) expect(row.success + row.destroy + row.keep).toBeCloseTo(1, 10)
  })

  it('0～14 星不會爆裝（V272 之後失敗只是維持，不降星）', () => {
    for (const row of STAR_ODDS.filter((r) => r.from < 15)) expect(row.destroy).toBe(0)
  })

  it('15 星開始有破壞率', () => {
    for (const row of STAR_ODDS.filter((r) => r.from >= 15)) expect(row.destroy).toBeGreaterThan(0)
  })

  it('Lv200／Lv250 用官方值，其他等級用反推的公式', () => {
    // 官方表：Lv200 的 0→1 是 223,200
    expect(starCost(200, 0)).toBe(223_200)
    expect(starCost(250, 19)).toBe(1_696_211_500)
    // 沒有官方值的等級：1000 + 等級³ × K，0→1 的 K 是 1/36
    expect(starCost(160, 0)).toBe(Math.round((1000 + 160 ** 3 / 36) / 100) * 100)
    expect(starCost(200, 30)).toBeNull()
  })

  it('官方表自己的異常照抄，不要「修正」：21→22 比 22→23 貴', () => {
    expect(starCost(200, 21)!).toBeGreaterThan(starCost(200, 22)!)
    // 費用在 20 星重置，所以 20→21 比 19→20 便宜一大截
    expect(starCost(200, 20)!).toBeLessThan(starCost(200, 19)!)
  })

  it('星力捕捉的加成預設關著（官方沒公布數值）', () => {
    expect(oddsAt(17)).toEqual(STAR_ODDS.find((r) => r.from === 17))
  })
})

describe('自己點的期望費用', () => {
  it('不會爆的那幾階：期望費用＝單價 ÷ 成功率', () => {
    const plan = selfStarPlan(200, 10, 11)!
    expect(plan.destroys).toBe(0)
    expect(plan.meso).toBe(Math.round(starCost(200, 10)! / 0.5))
  })

  it('15～17 星自動開防爆：費用 ×3，不爆裝', () => {
    const plan = selfStarPlan(200, 15, 18)!
    expect(plan.steps.every((s) => s.protected)).toBe(true)
    expect(plan.destroys).toBe(0)
    expect(plan.copies).toBe(0)
    // 15→16：成功率 30%、費用 ×3
    expect(plan.steps[0].meso).toBeCloseTo((starCost(200, 15)! * 3) / 0.3, 6)
  })

  it('0 星衝到 18 星完全不會爆裝', () => {
    const plan = selfStarPlan(200, 0, 18)!
    expect(plan.destroys).toBe(0)
    expect(plan.copies).toBe(0)
  })

  it('18 星以上沒有防爆：閉式解 T =（費用 ＋ 破壞率 × 修復費）÷ 成功率', () => {
    const plan = selfStarPlan(200, 18, 19)!
    const odds = oddsAt(18)!
    const restore = restoreCost(200, 18)!
    expect(plan.steps[0].protected).toBe(false)
    expect(plan.steps[0].meso).toBeCloseTo(
      (starCost(200, 18)! + odds.destroy * restore.meso) / odds.success,
      6,
    )
    // 每成功一階的期望爆裝次數 = 破壞率 ÷ 成功率
    expect(plan.steps[0].destroys).toBeCloseTo(odds.destroy / odds.success, 10)
    expect(plan.copies).toBeGreaterThan(0)
  })

  it('往上是累加的，而且不會倒退', () => {
    const a = selfStarPlan(200, 17, 20)!
    const b = selfStarPlan(200, 17, 19)!
    expect(a.meso).toBeGreaterThan(b.meso)
    expect(a.steps).toHaveLength(3)
  })

  it('沒衝＝不用錢', () => {
    expect(selfStarPlan(200, 22, 22)).toEqual({
      steps: [],
      meso: 0,
      destroys: 0,
      copies: 0,
      priced: true,
    })
  })

  // 使用者指出的重點：修復不是只付楓幣，還要交出 N 件一模一樣的裝備，
  // 而那 N 件就是基底的市價 —— 它才是整條路線最大的一筆。
  it('爆裝要賠的那幾件基底，照基底市價算進成本', () => {
    const 億 = 100_000_000
    const without = selfStarPlan(200, 18, 19)!
    const with50 = selfStarPlan(200, 18, 19, 50 * 億)!
    expect(without.priced).toBe(false)
    expect(with50.priced).toBe(true)
    // 18→19 要賠 1 件；差額 = 期望爆裝次數 × 1 件 × 單價
    const restore = restoreCost(200, 18)!
    expect(restore.copies).toBe(1)
    expect(with50.meso - without.meso).toBeCloseTo(with50.copies * 50 * 億, -2)
  })

  it('基底越貴，自己點越貴', () => {
    const 億 = 100_000_000
    const cheap = selfStarPlan(200, 20, 22, 10 * 億)!
    const dear = selfStarPlan(200, 20, 22, 300 * 億)!
    expect(dear.meso).toBeGreaterThan(cheap.meso)
    // 21→22 官方要 3 件，所以基底漲價的影響是倍數的
    expect(dear.copies).toBeGreaterThan(2)
  })

  it('不會爆的區間，填不填基底市價都一樣', () => {
    const 億 = 100_000_000
    expect(selfStarPlan(200, 0, 15, 300 * 億)!.meso).toBe(selfStarPlan(200, 0, 15)!.meso)
  })
})

describe('兩條路線比價', () => {
  it('便宜的排前面，而且兩條都列出來', () => {
    const routes = starRoutes(200, 17, 18)
    expect(new Set(routes.map((r) => r.label))).toEqual(new Set(['自己點', '買星力券']))
    const priced = routes.filter((r) => r.twd !== null).map((r) => r.twd!)
    expect(priced).toEqual([...priced].sort((a, b) => a - b))
  })

  it('沒填基底市價：自己點算不出台幣，排到有價的後面', () => {
    const routes = starRoutes(200, 20, 22)
    const self = routes.find((r) => r.label === '自己點')!
    expect(self.twd).toBeNull()
    expect(self.note).toContain('基底市價')
    expect(routes[0].label).toBe('買星力券')
  })

  it('填了基底市價：自己點就算得出台幣，可以跟券公平比', () => {
    const 億 = 100_000_000
    const routes = starRoutes(200, 20, 22, 30 * 億)
    const self = routes.find((r) => r.label === '自己點')!
    expect(self.twd).not.toBeNull()
    expect(self.note).toContain('含賠')
    const priced = routes.map((r) => r.twd!)
    expect(priced).toEqual([...priced].sort((a, b) => a - b))
  })

  it('基底夠貴的話，買券會反超自己點', () => {
    const 億 = 100_000_000
    expect(starRoutes(200, 20, 22, 10 * 億)[0].label).toBe('自己點')
    expect(starRoutes(200, 20, 22, 500 * 億)[0].label).toBe('買星力券')
  })

  // 台服的指定券很便宜（→15 星只要 0.25 億），所以 18 星以下一律是買券贏 ——
  // 這跟「自己點比較省」的直覺相反，但官方費用表擺在那裡：Lv200 光 14→15 一次就要 1.12 億，
  // 除以 30% 成功率是 3.73 億，比整張 15 星指定券貴十幾倍。
  it('18 星以下：買券一定比自己點便宜', () => {
    for (const [from, to] of [
      [0, 15],
      [15, 17],
      [17, 18],
    ]) {
      const routes = starRoutes(200, from, to)
      expect(routes[0].label, `${from}→${to}`).toBe('買星力券')
    }
  })

  // 18 星以上反過來：自己點的**楓幣**便宜得多（22→25 差兩倍以上），
  // 但要賠好幾件一模一樣的裝備 —— 那幾件值多少我們不知道，所以不給台幣、也不參加比價。
  it('高星自己點的楓幣比較少，但要賠裝備所以不給台幣', () => {
    const routes = starRoutes(200, 22, 25)
    const self = routes.find((r) => r.label === '自己點')!
    const ticket = routes.find((r) => r.label === '買星力券')!
    expect(self.meso).toBeLessThan(ticket.meso)
    expect(self.twd).toBeNull()
    expect(self.copies!).toBeGreaterThan(1)
  })
})
