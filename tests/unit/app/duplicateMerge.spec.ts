// 內容一樣的複製品要合併；只要改過其中一份就會自動拆回兩筆。
//
// 合併的依據是 itemSignature —— 從**道具的內容**算的（名稱＋星數＋總數值＋潛能／附加），
// 不是「這件是複製來的」這種身世標記。所以改動之後標記自然消失，不用另外去清。
import { describe, expect, it } from 'vitest'
import { itemSignature } from '@/app/core/inventory'
import type { EquipmentItem } from '@/building/services/nexonApi'

const make = (over: Partial<EquipmentItem> = {}): EquipmentItem =>
  ({
    item_name: '口紅控制器標誌',
    starforce: '17',
    item_total_option: { int: '100', magic_power: '30' },
    potential_option_1: 'INT +13%',
    potential_option_2: 'INT +10%',
    potential_option_3: 'INT +10%',
    additional_potential_option_1: 'INT +7%',
    additional_potential_option_2: null,
    additional_potential_option_3: null,
    ...over,
  }) as EquipmentItem

describe('複製品的指紋', () => {
  it('原封不動複製 → 同一個指紋（會合併成一筆）', () => {
    expect(itemSignature(make())).toBe(itemSignature(make()))
  })

  it('洗過潛能 → 指紋不同（標記消失，拆回兩筆）', () => {
    const cubed = make({ potential_option_3: 'INT +13%' })
    expect(itemSignature(cubed)).not.toBe(itemSignature(make()))
  })

  it('衝過星 → 指紋不同', () => {
    expect(itemSignature(make({ starforce: '18' }))).not.toBe(itemSignature(make()))
  })

  it('點過卷軸（總數值變了）→ 指紋不同', () => {
    const scrolled = make({
      item_total_option: { int: '100', magic_power: '60' },
    } as Partial<EquipmentItem>)
    expect(itemSignature(scrolled)).not.toBe(itemSignature(make()))
  })

  it('洗過附加潛能 → 指紋不同', () => {
    expect(itemSignature(make({ additional_potential_option_2: '全屬性 +5%' }))).not.toBe(
      itemSignature(make()),
    )
  })
})
