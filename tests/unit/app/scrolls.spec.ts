import { describe, expect, it } from 'vitest'
import {
  SCROLLS,
  addPick,
  blockedReason,
  defaultPrice,
  expectedRoll,
  removePick,
  rollOptions,
  scrollById,
  scrollCost,
  scrollEffect,
  scrollTargetsFor,
  scrollsFor,
  setPickRoll,
  type ScrollLayer,
} from '@/app/core/scrolls'

const byName = (name: string) => {
  const found = SCROLLS.find((scroll) => scroll.name === name)
  if (!found) throw new Error(`沒有 ${name}`)
  return found
}

describe('卷軸資料', () => {
  it('收了 94 種，id 不重複', () => {
    expect(SCROLLS).toHaveLength(94)
    expect(new Set(SCROLLS.map((s) => s.id)).size).toBe(94)
  })

  it('名字照遊戲的寫法拼', () => {
    expect(byName('V 防具魔力卷軸').attack).toBe(8)
    expect(byName('究極的黑暗雙手武器攻擊力卷軸').stat).toBe(14)
    expect(byName('真。極電飾品攻擊力卷軸').attack).toBe(4)
    expect(byName('正義單手武器攻擊力卷軸 60%').rate).toBe(0.6)
    expect(byName('飾品魔力卷軸 100%').tiers).toBeTruthy()
  })

  it('每張機率加起來都是 100%', () => {
    for (const scroll of SCROLLS) {
      const total = rollOptions(scroll).reduce((sum, [, p]) => sum + p, 0)
      expect(total, scroll.name).toBe(100)
    }
  })

  it('期望值對得上道具說明整理出來的數字', () => {
    expect(expectedRoll(byName('命運防具魔力卷軸'))).toBeCloseTo(10.01, 2)
    expect(expectedRoll(byName('救世飾品攻擊力卷軸'))).toBeCloseTo(11.37, 2)
    expect(expectedRoll(byName('星彩寵物裝備魔力卷軸'))).toBeCloseTo(13.3, 2)
    // 武器版整段 +5
    expect(expectedRoll(byName('命運雙手武器魔力卷軸'))).toBeCloseTo(15.01, 2)
    expect(expectedRoll(byName('星彩單手武器攻擊力卷軸'))).toBeCloseTo(18.3, 2)
    expect(expectedRoll(byName('優質單手武器魔力卷軸'))).toBeCloseTo(9.6, 2)
    expect(expectedRoll(byName('高級寵物裝備攻擊力卷軸 100%'))).toBeCloseTo(4.15, 2)
  })

  it('命運只能上 200 等以下', () => {
    const fortune = byName('命運飾品攻擊力卷軸')
    expect(blockedReason(fortune, 200)).toBe('')
    expect(blockedReason(fortune, 250)).toContain('200')
  })

  it('預設價：7 日平均，沒有就用目前最低，都沒有就是未定價', () => {
    expect(defaultPrice(byName('RED 防具魔力卷軸'))).toBe(635_880_000)
    expect(defaultPrice(byName('X 防具攻擊力卷軸'))).toBe(4_124_990_000)
    expect(defaultPrice(byName('星彩防具魔力卷軸'))).toBeNull()
  })
})

describe('效果', () => {
  it('武器版命運：四屬跟攻擊力加同一個數', () => {
    expect(scrollEffect(byName('命運雙手武器攻擊力卷軸'), 16)).toEqual({
      attackPower: 16,
      str: 16,
      dex: 16,
      int: 16,
      luk: 16,
    })
  })

  it('防具版命運只加魔攻', () => {
    expect(scrollEffect(byName('命運防具魔力卷軸'), 10)).toEqual({ magicPower: 10 })
  })

  it('沒給骰到多少就用最常出現的那個數', () => {
    expect(scrollEffect(byName('救世防具魔力卷軸'))).toEqual({ magicPower: 10 })
  })

  it('傳說雙手魔力卷有防禦 +10', () => {
    expect(scrollEffect(byName('傳說雙手武器魔力卷軸 100%'))).toEqual({
      magicPower: 5,
      str: 4,
      dex: 4,
      int: 4,
      luk: 4,
      armor: 10,
    })
  })
})

describe('部位', () => {
  it('名字寫哪就用哪', () => {
    expect(scrollTargetsFor('帽子').targets).toEqual(['armor'])
    expect(scrollTargetsFor('耳環').targets).toEqual(['accessory'])
    expect(scrollTargetsFor('長杖').targets).toEqual(['weapon2h'])
    expect(scrollTargetsFor('短杖').targets).toEqual(['weapon1h'])
  })

  it('心臟什麼都能上、勳章不能上', () => {
    expect(scrollTargetsFor('機器心臟').targets).toHaveLength(5)
    expect(scrollTargetsFor('勳章').targets).toEqual([])
  })

  it('不確定單雙手的武器兩種都列，而且講出來', () => {
    const result = scrollTargetsFor('陰陽扇')
    expect(result.targets).toEqual(['weapon1h', 'weapon2h'])
    expect(result.note).toContain('陰陽扇')
  })

  it('魔法職業的魔力卷排前面', () => {
    const list = scrollsFor('帽子', 'magic')
    expect(list[0].kind).toBe('magic')
    expect(list[list.length - 1].kind).toBe('attack')
  })
})

describe('製作台卷軸層', () => {
  const empty: ScrollLayer = { used: 0, total: 3, stats: { int: 5 } }

  it('用一張＝加進總數、拿掉＝減回去，原本手填的不動', () => {
    const v = byName('V 雙手武器魔力卷軸')
    const one = addPick(empty, v)
    expect(one.used).toBe(1)
    expect(one.stats).toEqual({ magicPower: 13, str: 11, dex: 11, int: 16, luk: 11 })
    expect(removePick(one, 0)).toEqual({ ...empty, picks: [] })
  })

  it('格子滿了不能再用', () => {
    const full = { ...empty, used: 3 }
    expect(addPick(full, byName('RED 防具魔力卷軸'))).toBe(full)
  })

  it('改骰到的數字只換那張的差', () => {
    const fortune = byName('命運防具魔力卷軸')
    const layer = addPick(empty, fortune, 9)
    expect(setPickRoll(layer, 0, 15).stats).toEqual({ int: 5, magicPower: 15 })
  })

  it('花費：60% 的算 1/0.6 張；沒有價的另外數，不當 0', () => {
    const red = byName('RED 防具魔力卷軸')
    const justice = byName('正義單手武器魔力卷軸 60%')
    const star = byName('星彩防具魔力卷軸')
    const price = (id: string) => (id === justice.id ? 60 : (defaultPrice(scrollById(id)!) ?? null))
    const cost = scrollCost([{ id: red.id }, { id: justice.id }, { id: star.id }], price)
    expect(cost.meso).toBe(635_880_000 + 100)
    expect(cost.unpriced).toBe(1)
  })
})
