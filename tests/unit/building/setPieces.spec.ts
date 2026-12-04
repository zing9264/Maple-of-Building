import { describe, expect, it } from 'vitest'
import { countSetPieces } from '@/building/data/equipmentSets'

// 套裝件數＝套裝欄亮了幾格。規則都是拿爬蟲快取裡的角色跟 API 的件數逐一對出來的。
describe('漆黑BOSS套裝', () => {
  it('四本受詛咒的魔導書都算（套裝欄寫「被詛咒的魔導書中擇1」）', () => {
    for (const book of [
      '受詛咒的赤魔導書',
      '受詛咒的青魔導書',
      '受詛咒的黃魔導書',
      '受詛咒的綠魔導書',
    ]) {
      expect(countSetPieces([book, '黑心']).counts['漆黑BOSS套裝']).toBe(2)
    }
  })
})

describe('紫翼耳環／紫翼戒指（飾品版幸運道具）', () => {
  const pitched3 = ['受詛咒的青魔導書', '黑心', '米特拉的憤怒：法師']
  const pens3 = ['頂級培羅德戒指', '頂級培羅德烙印墜飾', '頂級培羅德烙印腰帶']
  const count = (names: string[]) => countSetPieces(names).counts

  it('同一套已滿 3 件才補一件', () => {
    expect(count([...pitched3, '紫翼耳環'])['漆黑BOSS套裝']).toBe(4)
    expect(count(['黑心', '米特拉的憤怒：法師', '紫翼耳環'])['漆黑BOSS套裝']).toBe(2)
    expect(count(['頂級培羅德烙印腰帶', '紫翼耳環'])['頂級培羅德套裝']).toBe(1)
  })

  it('漆黑和培羅德同時補', () => {
    const counts = count([...pitched3, ...pens3, '紫翼耳環'])
    expect(counts['漆黑BOSS套裝']).toBe(4)
    expect(counts['頂級培羅德套裝']).toBe(4)
  })

  it('那一格已經有正品就不加', () => {
    expect(count([...pitched3, '巨大的恐怖', '紫翼戒指'])['漆黑BOSS套裝']).toBe(4)
    expect(count([...pens3, '紫翼戒指'])['頂級培羅德套裝']).toBe(3)
  })

  it('不會被列成查不到的裝備', () => {
    expect(countSetPieces(['紫翼耳環']).unknownItems).toEqual([])
  })
})

describe('同名戴兩件', () => {
  it('兩條頂級培羅德烙印墜飾只算一件', () => {
    const { counts } = countSetPieces([
      '頂級培羅德烙印墜飾',
      '頂級培羅德烙印墜飾',
      '頂級培羅德烙印腰帶',
    ])
    expect(counts['頂級培羅德套裝']).toBe(2)
  })
})
