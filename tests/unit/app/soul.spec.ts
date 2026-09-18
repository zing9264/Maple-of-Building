import { describe, expect, it } from 'vitest'
import { soulBaseline } from '@/app/core/model'
import {
  WORN_SOUL_ID,
  mergeSouls,
  parseSoulOption,
  resonanceAttack,
  soulFromWeapon,
  soulOptionText,
  type SoulItem,
} from '@/app/core/soul'
import type { EquipmentItem } from '@/building/services/nexonApi'

const weapon = (fields: Record<string, unknown>): EquipmentItem =>
  ({ item_name: '創世陰陽扇', soul_name: null, soul_option: null, ...fields }) as EquipmentItem

describe('共鳴的攻擊力', () => {
  it('兩段線性，三筆實測都吻合', () => {
    expect(resonanceAttack(16)).toBe(36) // 主教，API soul_weapon_power_increase
    expect(resonanceAttack(61)).toBe(82) // 陰陽師，同上
    expect(resonanceAttack(69)).toBe(98) // 命運之劍的遊戲提示框
    expect(resonanceAttack(60)).toBe(80)
    expect(resonanceAttack(100)).toBe(160)
    expect(resonanceAttack(0)).toBe(0)
  })
})

describe('從武器上把靈魂拆下來', () => {
  it('階級、等級、烙印', () => {
    const soul = soulFromWeapon(
      weapon({
        soul_weapon_grade: '7',
        soul_weapon_level: '61',
        soul_weapon_option: '全屬性 +4%',
      }),
    )
    expect(soul).toEqual({
      id: WORN_SOUL_ID,
      locked: true,
      name: '身上的靈魂',
      grade: 7,
      level: 61,
      option: '全屬性 +4%',
    })
  })

  it('沒啟用靈魂武器就是沒有，不要生出一件空的', () => {
    expect(soulFromWeapon(weapon({ soul_weapon_grade: null, soul_weapon_level: null }))).toBeNull()
    expect(soulFromWeapon(null)).toBeNull()
  })
})

describe('同步之後的靈魂清單', () => {
  const synced: SoulItem = {
    id: WORN_SOUL_ID,
    locked: true,
    name: '身上的靈魂',
    grade: 7,
    level: 62,
    option: '全屬性 +4%',
  }
  const made: SoulItem = { ...synced, id: 'soul:x', locked: false, option: 'INT +15%' }
  const stale: SoulItem = { ...synced, level: 61 }

  it('帶鎖的換成新的，自己做的留著，選中的不變', () => {
    const merged = mergeSouls([stale, made], 'soul:x', synced)
    expect(merged.souls).toEqual([synced, made])
    expect(merged.soulId).toBe('soul:x')
  })

  it('選中的那件不見了就退回身上那件', () => {
    expect(mergeSouls([stale], 'soul:gone', synced).soulId).toBe(WORN_SOUL_ID)
  })

  it('這次同步沒有靈魂：帶鎖的那件要消失，不能留著上次的', () => {
    expect(mergeSouls([stale, made], WORN_SOUL_ID, null)).toEqual({
      souls: [made],
      soulId: 'soul:x',
    })
  })
})

describe('烙印', () => {
  it('文字與欄位來回', () => {
    expect(soulOptionText('全屬性', 4)).toBe('全屬性 +4%')
    expect(soulOptionText('全屬性', 0)).toBe('')
    expect(parseSoulOption('攻擊Boss怪物時傷害 +30%')).toEqual({
      label: '攻擊Boss怪物時傷害',
      value: 30,
    })
    expect(parseSoulOption('')).toEqual({ label: '', value: 0 })
  })

  it('全屬性攤到四項屬性的 ％ —— 陰陽師 LUK 差 112 就是少了這個', () => {
    const source = soulBaseline(
      { id: 'x', locked: false, name: '', grade: 7, level: 61, option: '全屬性 +4%' },
      285,
    )
    expect(source.percent).toEqual({ str: 4, dex: 4, int: 4, luk: 4 })
    expect(source.flat).toEqual({})
  })

  it('BOSS 傷害進 ％；無視防禦不進戰鬥力，不收', () => {
    const boss = soulBaseline(
      {
        id: 'x',
        locked: false,
        name: '',
        grade: 10,
        level: 100,
        option: '攻擊Boss怪物時傷害 +30%',
      },
      285,
    )
    expect(boss.percent).toEqual({ bossDamage: 30 })
    const ignore = soulBaseline(
      { id: 'x', locked: false, name: '', grade: 10, level: 100, option: '無視怪物防禦率 +40%' },
      285,
    )
    expect(ignore.percent).toEqual({})
  })

  it('沒有靈魂就是空的來源', () => {
    expect(soulBaseline(null, 285).percent).toEqual({})
  })
})
