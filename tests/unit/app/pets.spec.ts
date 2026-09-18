import { describe, expect, it } from 'vitest'
import { assignSlot } from '@/app/core/inventory'
import { duplicatePet, orphanGearSlots, petLoadout, syncedPets } from '@/app/core/pets'
import type { PetInfo } from '@/building/services/nexonApi'

/** 主教：三隻寵物，兩件寵物裝備 */
const BISHOP: PetInfo[] = [
  {
    name: '雲羊',
    itemName: '雲羊的蝴蝶結',
    icon: 'a.png',
    itemIcon: 'a-gear.png',
    options: [{ type: '魔法攻擊力', value: '105' }],
  },
  {
    name: '紅毛獸',
    itemName: '紅毛獸的項圈',
    options: [{ type: '魔法攻擊力', value: '105' }],
  },
  { name: '粉兔', itemName: '', options: [] },
]

describe('同步來的寵物變成道具', () => {
  const synced = syncedPets(BISHOP)

  it('寵物三件、寵物裝備只有穿著的那兩件，全部帶鎖', () => {
    expect(synced.items.map((item) => `${item.kind}:${item.name}`)).toEqual([
      'pet:雲羊',
      'gear:雲羊的蝴蝶結',
      'pet:紅毛獸',
      'gear:紅毛獸的項圈',
      'pet:粉兔',
    ])
    expect(synced.items.every((item) => item.locked)).toBe(true)
  })

  it('身上那一組：寵物裝備跟著牠的寵物在同一個編號', () => {
    expect(synced.worn).toEqual({
      pet0: 'pet:0',
      petGear0: 'petgear:0',
      pet1: 'pet:1',
      petGear1: 'petgear:1',
      pet2: 'pet:2',
    })
  })

  it('原樣攤回去，模型拿到的跟 API 給的一樣', () => {
    const back = petLoadout(synced.worn, synced.items)
    expect(back.map((pet) => [pet.name, pet.itemName, pet.options])).toEqual(
      BISHOP.map((pet) => [pet.name, pet.itemName, pet.options]),
    )
  })

  it('沒有寵物資料也不會炸', () => {
    expect(syncedPets(undefined)).toEqual({ items: [], worn: {} })
  })
})

describe('換寵物', () => {
  const { items, worn } = syncedPets(BISHOP)

  it('拿掉一隻：帶的隻數少一（套組攻擊力會掉一階），牠身上的裝備也跟著沒效', () => {
    const map = { ...worn }
    delete map.pet0
    const loadout = petLoadout(map, items)
    expect(loadout.map((pet) => pet.name)).toEqual(['紅毛獸', '粉兔'])
    expect(orphanGearSlots(map)).toEqual(['petGear0'])
  })

  it('把寵物裝備移到沒穿的那一隻身上', () => {
    const map = assignSlot(worn, 'petGear2', 'petgear:0')
    const loadout = petLoadout(map, items)
    expect(loadout[0].itemName).toBe('')
    expect(loadout[2]).toMatchObject({ name: '粉兔', itemName: '雲羊的蝴蝶結' })
  })

  it('格子裡放錯種類（寵物格放了裝備）不算', () => {
    expect(petLoadout({ pet0: 'petgear:0' }, items)).toEqual([])
  })
})

describe('拿別隻角色的寵物', () => {
  it('複製過來的是自己的：不鎖、記得是誰的、改它不會動到原主', () => {
    const source = syncedPets(BISHOP).items[1]
    const copy = duplicatePet(source, '另一隻角色')
    expect(copy).toMatchObject({ locked: false, kind: 'gear', from: '另一隻角色' })
    expect(copy.id).not.toBe(source.id)
    copy.options[0].value = '120'
    expect(source.options[0].value).toBe('105')
  })

  it('陰陽師沒有寵物裝備，借主教的兩件：模型拿到的就是兩件都有數值', () => {
    const own = syncedPets([
      { name: '小白', itemName: '', options: [] },
      { name: '小黑', itemName: '', options: [] },
    ])
    const borrowed = syncedPets(BISHOP)
      .items.filter((item) => item.kind === 'gear')
      .map((item) => duplicatePet(item, '另一隻角色'))
    const map = { ...own.worn, petGear0: borrowed[0].id, petGear1: borrowed[1].id }
    const loadout = petLoadout(map, [...own.items, ...borrowed])
    expect(loadout.map((pet) => pet.options[0]?.value)).toEqual(['105', '105'])
  })
})
