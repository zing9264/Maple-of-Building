import { describe, expect, it } from 'vitest'
import { explainGap, soulExplainsGap } from '@/app/core/detail'
import { cashBaseline, petPotentialTotal } from '@/building/core/baselineExtra'
import type { PetInfo } from '@/building/services/nexonApi'

describe('對帳差額換算', () => {
  it('蓮的攻擊力：API 面板 3,831、遊戲與重建 3,774 —— 差的 57 正好是基本數值 +35', () => {
    // 遊戲提示框：基本數值 2330、% 數值 62%
    expect(explainGap({ flat: 2330, percent: 62, noApply: 0 }, 3831)).toContain('［基本數值］+35')
  })

  it('陰陽師的 LUK：少了靈魂烙印的全屬性 4%', () => {
    // floor(2821 × 2.34) + 650 = 7251，面板 7363
    expect(explainGap({ flat: 2821, percent: 134, noApply: 650 }, 7363)).toContain('［% 數值］+4%')
  })

  it('面板比較小也換算得出來', () => {
    expect(explainGap({ flat: 2365, percent: 62, noApply: 0 }, 3774)).toContain('［基本數值］-35')
  })

  it('沒有差就不講話', () => {
    expect(explainGap({ flat: 2330, percent: 62, noApply: 0 }, 3774)).toBe('')
  })
})

describe('差額剛好是靈魂武器共鳴', () => {
  const totals = { flat: 2330, percent: 62, noApply: 0 }

  it('蓮：靈魂 Lv.15 共鳴 +35，API 3,831 對遊戲 3,774 —— 認得出來', () => {
    expect(soulExplainsGap(totals, 3831, 35)).toBe(true)
  })

  it('差的不是共鳴那個數就不算：不能拿它當萬用藉口', () => {
    expect(soulExplainsGap(totals, 3831, 36)).toBe(false)
    expect(soulExplainsGap(totals, 3900, 35)).toBe(false)
  })

  it('沒有靈魂武器就不成立', () => {
    expect(soulExplainsGap(totals, 3831, 0)).toBe(false)
  })
})

describe('寵物的效果（遊戲列在「現金道具」那一行）', () => {
  it('套裝式疊加：一隻 5、兩隻 5+7、三隻 5+7+8', () => {
    expect(petPotentialTotal('BOSS怪物傷害', 1)).toBe(5)
    expect(petPotentialTotal('BOSS怪物傷害', 2)).toBe(12)
    expect(petPotentialTotal('BOSS怪物傷害', 3)).toBe(20)
    expect(petPotentialTotal('沒看過的類型', 1)).toBeNull()
  })

  const boss = { type: 'BOSS怪物傷害', step: 2, increase: 7 }
  /** 蓮實測：小佛羅拉與佛羅倫斯都是 BOSS（API 兩隻都回第 2 階 +7），弗洛裡安是無視防禦 */
  const pets: PetInfo[] = [
    { name: '小佛羅拉', itemName: '', options: [], potentials: [boss] },
    {
      name: '弗洛裡安',
      itemName: '',
      options: [],
      potentials: [{ type: '無視怪物防禦率', step: 1, increase: 5 }],
    },
    { name: '佛羅倫斯', itemName: '', options: [], potentials: [boss] },
  ]

  it('兩隻 BOSS 的合起來是 12%，不是各算各的 24% —— 跟提示框的「現金道具 12%」一樣', () => {
    const source = cashBaseline([], Date.now(), pets)
    expect(source.label).toBe('現金道具')
    expect(source.percent).toEqual({ bossDamage: 12 })
    expect(source.unrecognized).toEqual([])
  })

  it('階數用現在帶了幾隻去數：收掉一隻就掉回 5%，API 當初回的第 2 階不算數', () => {
    expect(cashBaseline([], Date.now(), [pets[0], pets[1]]).percent).toEqual({ bossDamage: 5 })
  })

  it('借一隻別人的 BOSS 寵物湊到三隻：20%', () => {
    const borrowed: PetInfo = { name: '借來的', itemName: '', options: [], potentials: [boss] }
    expect(cashBaseline([], Date.now(), [pets[0], pets[2], borrowed]).percent).toEqual({
      bossDamage: 20,
    })
  })

  it('看不懂的、或跟我們的表對不上的，要講出來，不能安靜地少算', () => {
    const odd: PetInfo[] = [
      {
        name: '怪寵',
        itemName: '',
        options: [],
        potentials: [{ type: '爆擊傷害', step: 1, increase: 3 }],
      },
      {
        name: '改版後',
        itemName: '',
        options: [],
        potentials: [{ type: 'BOSS怪物傷害', step: 2, increase: 9 }],
      },
    ]
    const source = cashBaseline([], Date.now(), odd)
    expect(source.unrecognized).toHaveLength(2)
    expect(source.percent).toEqual({})
  })

  it('舊的同步紀錄沒有這一欄也不會炸', () => {
    expect(
      cashBaseline([], Date.now(), [{ name: '舊的', itemName: '', options: [] }]).percent,
    ).toEqual({})
  })
})
