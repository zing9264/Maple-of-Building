import { describe, expect, it } from 'vitest'
import { lineRank } from '@/app/core/itemView'
import type { EquipmentItem } from '@/building/services/nexonApi'

const hat = {
  item_equipment_part: '帽子',
  item_name: '永恆法師帽',
  item_base_option: { base_equipment_level: 250 },
} as unknown as EquipmentItem

describe('每一條詞自己的階級', () => {
  it('傳說帽子 INT 10%／13%／13% → 罕見・傳說・傳說', () => {
    const ranks = ['INT +10%', 'INT +13%', 'INT +13%'].map(
      (text) => lineRank(text, hat, 'main', 'legendary').rank,
    )
    expect(ranks).toEqual(['unique', 'legendary', 'legendary'])
  })

  it('查不到的用整件的階級，而且標出來', () => {
    expect(lineRank('亂打的詞', hat, 'main', 'legendary')).toEqual({
      rank: 'legendary',
      guessed: true,
    })
  })
})
