import { describe, expect, it } from 'vitest'
import { fingerprint } from '@/app/stores/game'
import type { RawCharacterData } from '@/building/services/nexonApi'

const raw = (int: string, ring = '規範戒指'): RawCharacterData =>
  ({
    stat: { final_stat: [{ stat_name: 'INT', stat_value: int }] },
    equipment: [
      { item_equipment_slot: '戒指1', item_name: ring, item_total_option: { int: '10' } },
    ],
    cashItems: [],
    presetNo: 1,
  }) as unknown as RawCharacterData

describe('官方資料的指紋', () => {
  // API 不給資料時間（date 一律 null），只能靠「跟上次一不一樣」判斷官方更新了沒
  it('內容一樣指紋就一樣', () => {
    expect(fingerprint(raw('46454'))).toBe(fingerprint(raw('46454')))
  })

  it('面板或裝備一變就不同', () => {
    expect(fingerprint(raw('46024'))).not.toBe(fingerprint(raw('46454')))
    expect(fingerprint(raw('46454', '永續戒指'))).not.toBe(fingerprint(raw('46454')))
  })
})
