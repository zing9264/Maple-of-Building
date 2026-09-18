import { describe, expect, it } from 'vitest'
import { hasWeaponFinalDamage, weaponSetFromName } from '@/building/core/weaponDerive'

/**
 * 10% 終傷是創世與命運武器共有的。
 * 玩家最在意的比較就是「創世換命運」—— 只認創世的話，換上命運會平白少 ×1.1，
 * 結論整個反過來。這個錯實際發生過（原本寫死 weaponSet === 'genesis'）。
 */
describe('hasWeaponFinalDamage', () => {
  it('創世有', () => {
    expect(hasWeaponFinalDamage('genesis')).toBe(true)
  })

  it('命運也有 —— 它是創世的升階，效果繼承', () => {
    expect(hasWeaponFinalDamage('fortune')).toBe(true)
  })

  it('其他系列沒有', () => {
    expect(hasWeaponFinalDamage('arcane')).toBe(false)
    expect(hasWeaponFinalDamage('absolab')).toBe(false)
    expect(hasWeaponFinalDamage('fafnir')).toBe(false)
  })

  it('認不出系列時不算 —— 寧可少算也不要憑空多 10%', () => {
    expect(hasWeaponFinalDamage('')).toBe(false)
  })

  it('從武器名稱一路推下來也成立', () => {
    expect(hasWeaponFinalDamage(weaponSetFromName('創世長杖'))).toBe(true)
    expect(hasWeaponFinalDamage(weaponSetFromName('命運長杖'))).toBe(true)
    expect(hasWeaponFinalDamage(weaponSetFromName('神秘冥界幽靈長杖'))).toBe(false)
  })
})

describe('武器系列從名稱認', () => {
  it('神祕武器：遊戲寫「祕」、上游的表寫「秘」，異體字不能害整個系列認不得', () => {
    expect(weaponSetFromName('神祕冥界幽靈之劍')).toBe('arcane')
    expect(weaponSetFromName('神秘冥界幽靈之劍')).toBe('arcane')
  })

  it('其他系列照舊', () => {
    expect(weaponSetFromName('創世長杖')).toBe('genesis')
    expect(weaponSetFromName('命運之劍')).toBe('fortune')
    expect(weaponSetFromName('航海師之劍')).toBe('absolab')
    expect(weaponSetFromName('楓葉之劍')).toBe('')
  })
})
