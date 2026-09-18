import { describe, expect, it } from 'vitest'
import {
  duplicateFamiliar,
  familiarLineTexts,
  familiarSummary,
  syncedFamiliars,
} from '@/app/core/familiars'
import { assignSlot, duplicateItem, type AppItem } from '@/app/core/inventory'
import type { FamiliarData, FamiliarEntry, EquipmentItem } from '@/building/services/nexonApi'

const entry = (partial: Partial<FamiliarEntry> & { familiar_name: string }): FamiliarEntry =>
  ({
    familiar_state: 'registered',
    familiar_grade: null,
    familiar_level: 1,
    option_level: 1,
    summoned_flag: 'false',
    slot_id: 'not link',
    option: [],
    ...partial,
  }) as FamiliarEntry

/** 285 級陰陽師的實際配置：紅寶召喚中、綠海馬在羈絆第 1 格 */
const DATA: FamiliarData = {
  linkSlots: [
    { slot_id: '1', familiar_name: '綠海馬', active_flag: 'true' },
    { slot_id: '2', familiar_name: null, active_flag: 'false' },
    { slot_id: 'vip', familiar_name: null, active_flag: 'false' },
  ],
  entries: [
    entry({
      familiar_name: '綠海馬',
      familiar_state: 'linked',
      slot_id: '1',
      option: [
        { option_no: 2, option_name: 'INT (%)', option_value: '4' },
        { option_no: 3, option_name: 'INT (%)', option_value: '4' },
      ],
    }),
    entry({
      familiar_name: '紅寶',
      summoned_flag: 'true',
      option: [{ option_no: 1, option_name: '最終傷害 (%)', option_value: '20' }],
    }),
    entry({
      familiar_name: '喇叭花花盆',
      option: [{ option_no: 3, option_name: '魔法攻擊力 (%)', option_value: '4' }],
    }),
  ],
}

describe('同步來的萌獸變成道具', () => {
  const synced = syncedFamiliars(DATA)

  it('每一隻都是一件帶鎖的道具，沒上場的也在（可以拿來換）', () => {
    expect(synced.items.map((item) => item.id)).toEqual([
      'fam:綠海馬',
      'fam:紅寶',
      'fam:喇叭花花盆',
    ])
    expect(synced.items.every((item) => item.locked)).toBe(true)
  })

  it('身上那一組：一格召喚、羈絆照 API 的格子編號', () => {
    expect(synced.worn).toEqual({ summon: 'fam:紅寶', bond1: 'fam:綠海馬' })
    expect(synced.vipOpen).toBe(false)
  })

  it('羈絆格過期了，掛在上面的不算', () => {
    const expired = syncedFamiliars({
      ...DATA,
      linkSlots: [{ slot_id: '1', familiar_name: '綠海馬', active_flag: 'false' }],
    })
    expect(expired.worn).toEqual({ summon: 'fam:紅寶' })
  })

  it('沒有萌獸資料也不會炸', () => {
    expect(syncedFamiliars(undefined)).toEqual({ items: [], worn: {}, vipOpen: false })
  })
})

describe('換萌獸要看得出差多少', () => {
  const { items, worn } = syncedFamiliars(DATA)

  it('身上：終傷 20%、INT 8%', () => {
    const summary = familiarSummary(worn, items)
    expect(summary.finalDamageSources).toEqual([20])
    expect(summary.statPercent?.int).toBe(8)
    expect(summary.magicPowerPercent).toBe(0)
  })

  it('羈絆 1 換成喇叭花花盆：INT 8% 沒了，多了魔攻 4%', () => {
    const next = familiarSummary(assignSlot(worn, 'bond1', 'fam:喇叭花花盆'), items)
    expect(next.statPercent?.int).toBe(0)
    expect(next.magicPowerPercent).toBe(4)
    expect(next.finalDamageTotal).toBe(20)
  })

  it('同一隻只能放一格：把召喚中的拖到羈絆格＝兩格對調，不會變兩隻', () => {
    const swapped = assignSlot(worn, 'bond1', 'fam:紅寶')
    expect(swapped).toEqual({ bond1: 'fam:紅寶', summon: 'fam:綠海馬' })
    expect(familiarSummary(swapped, items).finalDamageSources).toEqual([20])
  })

  it('格子指到已經不存在的萌獸就當空的', () => {
    expect(familiarSummary({ summon: 'fam:不存在' }, items).finalDamageTotal).toBe(0)
  })
})

describe('自己做的萌獸', () => {
  it('複製來改：不鎖、詞條是自己的一份，改它不會動到同步來的那隻', () => {
    const source = syncedFamiliars(DATA).items[1]
    const copy = duplicateFamiliar(source)
    expect(copy.locked).toBe(false)
    expect(copy.id).not.toBe(source.id)
    copy.lines[0].value = 40
    expect(source.lines[0].value).toBe(20)
  })

  it('哪幾條會進面板標得出來（固定值是萌獸自己的，不是角色的）', () => {
    const texts = familiarLineTexts({
      id: 'x',
      locked: false,
      name: '',
      lines: [
        { name: '最終傷害%', value: 20 },
        { name: 'INT', value: 4 },
        { name: '', value: 0 },
      ],
    })
    expect(texts.map((line) => line.useful)).toEqual([true, false])
  })
})

describe('拿別隻角色的裝備', () => {
  const source: AppItem = {
    id: 'worn:戒指1',
    kind: 'worn',
    locked: true,
    preset: 1,
    api: { item_name: '巨大的恐怖', item_equipment_slot: '戒指1' } as EquipmentItem,
  }

  it('複製過來的是自己的：不鎖、記得是誰的、改它不會動到原主', () => {
    const copy = duplicateItem(source, 1, '另一隻角色')
    expect(copy).toMatchObject({ kind: 'made', locked: false, from: '另一隻角色' })
    expect(copy.preset).toBeUndefined()
    copy.api.item_name = '改過了'
    expect(source.api.item_name).toBe('巨大的恐怖')
  })

  it('自己複製自己的不會有來源', () => {
    expect(duplicateItem(source).from).toBeUndefined()
  })
})
