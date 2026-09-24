// 套服佔兩格：穿上套服，褲子那一格就不算數。
import { describe, expect, it } from 'vitest'
import { applyOverall, fitsSlot } from '@/app/core/slots'
import { assignSlot, type AppItem } from '@/app/core/inventory'
import type { EquipmentItem } from '@/building/services/nexonApi'

const item = (part: string, slot: string, name = part): EquipmentItem =>
  ({ item_equipment_part: part, item_equipment_slot: slot, item_name: name }) as EquipmentItem

describe('套服', () => {
  it('只放得進上衣那一格', () => {
    const overall = item('套服', '')
    expect(fitsSlot(overall, '上衣')).toBe(true)
    expect(fitsSlot(overall, '褲/裙')).toBe(false)
    expect(fitsSlot(overall, '帽子')).toBe(false)
  })

  it('上衣是套服時，褲子那一格的道具不算數', () => {
    const list = [
      item('套服', '上衣', '滅龍騎士盔甲'),
      item('褲/裙', '褲/裙', '永恆法師褲'),
      item('帽子', '帽子'),
    ]
    expect(applyOverall(list).map((i) => i.item_name)).toEqual(['滅龍騎士盔甲', '帽子'])
  })

  it('穿的是一般上衣就不動它', () => {
    const list = [item('上衣', '上衣', '永恆法師長袍'), item('褲/裙', '褲/裙', '永恆法師褲')]
    expect(applyOverall(list)).toHaveLength(2)
  })

  it('套服放在別的格子不算（只認上衣那一格）', () => {
    const list = [item('套服', '褲/裙'), item('褲/裙', '褲/裙')]
    expect(applyOverall(list)).toHaveLength(2)
  })
})

describe('穿上去會自動脫掉另一件', () => {
  const items: AppItem[] = [
    { id: 'overall', kind: 'made', locked: false, api: item('套服', '', '滅龍騎士盔甲') },
    { id: 'top', kind: 'worn', locked: true, api: item('上衣', '', '永恆法師長袍') },
    { id: 'pants', kind: 'worn', locked: true, api: item('褲/裙', '', '永恆法師褲') },
  ]

  it('穿套服 → 褲子自動卸下（不是兩件都在身上）', () => {
    const map = { 上衣: 'top', '褲/裙': 'pants', 帽子: 'hat' }
    const next = assignSlot(map, '上衣', 'overall', items)
    expect(next['上衣']).toBe('overall')
    expect(next['褲/裙']).toBeUndefined()
    expect(next['帽子']).toBe('hat')
  })

  it('穿著套服再穿褲子 → 套服自動卸下', () => {
    const map = { 上衣: 'overall' }
    const next = assignSlot(map, '褲/裙', 'pants', items)
    expect(next['褲/裙']).toBe('pants')
    expect(next['上衣']).toBeUndefined()
  })

  it('一般上衣照舊，不會動到褲子', () => {
    const map = { 上衣: 'overall', 帽子: 'hat' }
    const next = assignSlot(map, '上衣', 'top', items)
    expect(next['上衣']).toBe('top')
    expect(next['褲/裙']).toBeUndefined()
  })

  it('沒給 items 就不套規則（萌獸、寵物走同一支）', () => {
    const map = { 上衣: 'top', '褲/裙': 'pants' }
    expect(assignSlot(map, '上衣', 'overall')['褲/裙']).toBe('pants')
  })
})
