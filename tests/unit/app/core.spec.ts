import { describe, expect, it } from 'vitest'
import {
  activeEventTotals,
  emptyCalibration,
  isExpired,
  toManualInput,
  type EventSkill,
} from '@/app/core/calibration'
import {
  assignSlot,
  duplicateItem,
  equipmentOf,
  itemSignature,
  mergeSync,
  presetLoadout,
  pruneSlotMap,
  type AppItem,
} from '@/app/core/inventory'
import { computeLoadout, ignoreDefenseAfterSwap, type CharacterSources } from '@/app/core/model'
import { fitsSlot } from '@/app/core/slots'
import type { EquipmentItem } from '@/building/services/nexonApi'
import extra from '../building/fixtures/baseline-extra.json'

const item = (slot: string, part: string, name: string, more: Partial<EquipmentItem> = {}) =>
  ({
    item_equipment_slot: slot,
    item_equipment_part: part,
    item_name: name,
    item_base_option: {},
    item_total_option: {},
    item_add_option: {},
    item_etc_option: {},
    item_starforce_option: {},
    starforce: '0',
    scroll_upgrade: '0',
    scroll_upgradeable_count: '0',
    cuttable_count: '0',
    golden_hammer_flag: '',
    potential_option_grade: null,
    potential_option_1: null,
    potential_option_2: null,
    potential_option_3: null,
    additional_potential_option_grade: null,
    additional_potential_option_1: null,
    additional_potential_option_2: null,
    additional_potential_option_3: null,
    soul_name: null,
    soul_option: null,
    ...more,
  }) as EquipmentItem

describe('同步對物品欄做了什麼', () => {
  const hat = item('帽子', '帽子', '永恆法師帽', { item_total_option: { int: '100' } })
  const bossRing = item('戒指1', '戒指', '打王戒指', { item_total_option: { int: '30' } })
  const dropRing = item('戒指1', '戒指', '掉寶戒指', { item_total_option: { luk: '5' } })

  const synced = {
    presetNo: 1,
    equipment: [hat, bossRing],
    presets: { 1: [hat, bossRing], 2: [hat, dropRing], 3: [] },
  }

  it('身上那一組鎖定，id 用格子命名，重新同步也是同一個 id', () => {
    const { items, worn } = mergeSync([], synced)
    const wornItems = items.filter((i) => i.kind === 'worn')
    expect(wornItems.map((i) => i.id)).toEqual(['worn:帽子', 'worn:戒指1'])
    expect(wornItems.every((i) => i.locked)).toBe(true)
    expect(worn).toEqual({ 帽子: 'worn:帽子', 戒指1: 'worn:戒指1' })
  })

  it('三組 preset 共用的那幾件不重複收 —— 不然物品欄會多出五十件一樣的東西', () => {
    const { items, presetMaps } = mergeSync([], synced)
    expect(items.filter((i) => i.api.item_name === '永恆法師帽')).toHaveLength(1)
    // P2 的帽子指向身上那件；只有掉寶戒指是新的
    expect(presetMaps[2]).toEqual({ 帽子: 'worn:帽子', 戒指1: 'p2:戒指1' })
    const drop = items.find((i) => i.id === 'p2:戒指1')
    expect(drop?.kind).toBe('preset')
    expect(drop?.locked).toBe(false)
  })

  it('重新同步只換掉同步來的，玩家自己的留著', () => {
    const first = mergeSync([], synced)
    const mine = duplicateItem(first.items[0])
    const second = mergeSync([...first.items, mine], {
      ...synced,
      presets: { 1: [], 2: [], 3: [] },
    })
    expect(second.items.some((i) => i.id === mine.id)).toBe(true)
    expect(second.items.some((i) => i.id === 'p2:戒指1')).toBe(false)
  })

  it('SET 裡指到已經消失的道具要拿掉', () => {
    const { items } = mergeSync([], { ...synced, presets: { 1: [], 2: [], 3: [] } })
    expect(pruneSlotMap({ 帽子: 'worn:帽子', 戒指1: 'p2:戒指1' }, items)).toEqual({
      帽子: 'worn:帽子',
    })
  })

  it('複製出來的不鎖、是獨立的一份', () => {
    const source: AppItem = { id: 'worn:帽子', kind: 'worn', locked: true, api: hat }
    const copy = duplicateItem(source)
    expect(copy.locked).toBe(false)
    expect(copy.kind).toBe('made')
    copy.api.item_name = '改過的'
    expect(hat.item_name).toBe('永恆法師帽')
  })

  it('指紋：數值一樣就是同一件，潛能不同就不是', () => {
    expect(itemSignature(hat)).toBe(itemSignature({ ...hat }))
    expect(itemSignature(hat)).not.toBe(itemSignature({ ...hat, potential_option_1: 'INT +13%' }))
  })

  it('道具放進哪一格，欄位名稱就跟著那一格 —— 武器校正是認「武器」那一格的', () => {
    const items: AppItem[] = [{ id: 'a', kind: 'made', locked: false, api: bossRing }]
    expect(equipmentOf({ 戒指3: 'a' }, items)[0].item_equipment_slot).toBe('戒指3')
  })
})

describe('載入遊戲的 preset', () => {
  const worn = { 帽子: 'worn:帽子', 戒指1: 'worn:戒指1', 圖騰1: 'worn:圖騰1', 寶石: 'worn:寶石' }
  const active = { 帽子: 'worn:帽子', 戒指1: 'worn:戒指1' }
  const farming = { 帽子: 'worn:帽子', 戒指1: 'p3:戒指1' }

  it('圖騰與寶石不在遊戲的 preset 裡，要沿用身上的 —— 不然載入之後這幾格是空的', () => {
    expect(presetLoadout(worn, active, farming)).toEqual({
      帽子: 'worn:帽子',
      戒指1: 'p3:戒指1',
      圖騰1: 'worn:圖騰1',
      寶石: 'worn:寶石',
    })
  })

  it('preset 裡真的沒穿的格子就是空的，不會被身上那件補上', () => {
    // 那一組 preset 沒戴戒指1，就是沒戴；戒指1 是 preset 管的格子
    expect(presetLoadout(worn, active, { 帽子: 'worn:帽子' })).toEqual({
      帽子: 'worn:帽子',
      圖騰1: 'worn:圖騰1',
      寶石: 'worn:寶石',
    })
  })
})

describe('把道具放進格子', () => {
  it('空格直接放', () => {
    expect(assignSlot({ 帽子: 'h' }, '戒指1', 'a')).toEqual({ 帽子: 'h', 戒指1: 'a' })
  })

  it('換掉原本那件', () => {
    expect(assignSlot({ 戒指1: 'a' }, '戒指1', 'b')).toEqual({ 戒指1: 'b' })
  })

  it('已經戴在別格的那顆拿過來＝兩格對調，不會同一顆出現兩次', () => {
    expect(assignSlot({ 戒指1: 'a', 戒指2: 'b' }, '戒指1', 'b')).toEqual({ 戒指1: 'b', 戒指2: 'a' })
  })

  it('拿到空格：原本那格就空了', () => {
    expect(assignSlot({ 戒指2: 'b' }, '戒指1', 'b')).toEqual({ 戒指1: 'b' })
  })

  it('不動到傳進來的那份', () => {
    const map = { 戒指1: 'a' }
    assignSlot(map, '戒指1', 'b')
    expect(map).toEqual({ 戒指1: 'a' })
  })
})

describe('哪件道具能放哪一格', () => {
  it('戒指1~4 都收戒指，墜飾2 收墜飾', () => {
    expect(fitsSlot(item('戒指1', '戒指', 'r'), '戒指4')).toBe(true)
    expect(fitsSlot(item('墜飾', '墜飾', 'p'), '墜飾2')).toBe(true)
    expect(fitsSlot(item('戒指1', '戒指', 'r'), '墜飾')).toBe(false)
  })

  it('武器的部位名稱隨職業而異，用歸類判斷', () => {
    expect(fitsSlot(item('武器', '長杖', '創世長杖'), '武器')).toBe(true)
    expect(fitsSlot(item('輔助武器', '盾牌', '盾'), '武器')).toBe(false)
    expect(fitsSlot(item('輔助武器', '盾牌', '盾'), '輔助武器')).toBe(true)
  })
})

describe('校正', () => {
  const event = (more: Partial<EventSkill>): EventSkill => ({
    id: 'e',
    name: '特別課程',
    expire: '',
    atk: '5',
    allStat: '10',
    bossDamage: '15',
    critDamage: '',
    ...more,
  })
  const now = new Date('2026-09-17T12:00:00')

  it('到期日當天還算，隔天失效', () => {
    expect(isExpired(event({ expire: '2026-09-17' }), now)).toBe(false)
    expect(isExpired(event({ expire: '2026-09-16' }), now)).toBe(true)
    expect(isExpired(event({ expire: '' }), now)).toBe(false)
  })

  it('過期的活動技能留在清單裡，只是不算', () => {
    const totals = activeEventTotals([event({}), event({ expire: '2026-01-01' })], now)
    expect(totals).toEqual({ atk: 5, allStat: 10, bossDamage: 15, critDamage: 0 })
  })

  it('轉成核心公式的輸入：技能與師徒照抄，活動是加總', () => {
    const calibration = emptyCalibration()
    calibration.skill.mainFlat = '432'
    calibration.mentor.atk = '5'
    calibration.events = [event({}), event({ id: 'f', atk: '3', allStat: '', bossDamage: '' })]
    const manual = toManualInput(calibration, now)
    expect(manual.mainSkillFlat).toBe('432')
    expect(manual.mentorAtk).toBe('5')
    expect(manual.eventAtk).toBe('8')
    expect(manual.eventCritDmg).toBe('')
  })
})

describe('computeLoadout', () => {
  const character: CharacterSources = {
    job: '主教',
    level: 284,
    stat: [{ stat_name: 'AP配點INT', stat_value: '1438' }],
    setEffects: [],
    pets: [],
    symbols: [],
    hyperStat: [],
    hexaStat: extra.hexa,
    union: {
      raiderStat: extra.raiderStat,
      occupiedStat: extra.occupiedStat,
      artifactEffects: extra.artifactEffects,
      championBadge: extra.championBadge,
    },
    ability: extra.ability,
    title: extra.title,
  }
  const staff = (name: string) =>
    item('武器', '長杖', name, {
      item_total_option: { magic_power: '828' },
      item_add_option: { magic_power: '74', damage: '4' },
    })

  it('主教的主副屬與攻擊力欄位', () => {
    const result = computeLoadout(character, [], {})!
    expect(result.labels).toEqual({ main: 'INT', sub: 'LUK', attack: '魔法攻擊力' })
  })

  it('沒穿裝備時，BOSS 傷害就是聯盟＋神器＋能力＋HEXA：50 + 15 + 18 + 31', () => {
    expect(computeLoadout(character, [], {})!.stats.bossDamage).toBe(114)
  })

  it('武器星火的傷害% 算得進去', () => {
    const bare = computeLoadout(character, [], {})!
    const armed = computeLoadout(character, [staff('創世長杖')], {})!
    expect(armed.stats.damage - bare.stats.damage).toBe(4)
  })

  it('創世與命運都有 10% 終傷；其他武器沒有', () => {
    expect(computeLoadout(character, [staff('創世長杖')], {})!.stats.weaponFinalDamage).toBe(true)
    expect(computeLoadout(character, [staff('命運長杖')], {})!.stats.weaponFinalDamage).toBe(true)
    expect(
      computeLoadout(character, [staff('神秘冥界幽靈長杖')], {})!.stats.weaponFinalDamage,
    ).toBe(false)
  })

  it('名字對不上任何系列的武器要回報，不能安靜地跳過校正', () => {
    expect(computeLoadout(character, [staff('不知名的杖')], {})!.weapon.unknownSet).toBe(true)
  })

  it('認不得的職業回 null，不硬算', () => {
    expect(computeLoadout({ ...character, job: '不存在的職業' }, [], {})).toBeNull()
  })
})

describe('換裝之後的無視防禦', () => {
  it('把身上那幾條拿掉、新的疊回去；沒換就不變', () => {
    expect(ignoreDefenseAfterSwap(95.52, [30, 30], [30, 30])).toBeCloseTo(95.52, 2)
  })

  it('少一條 30% 會掉，但掉的不是 30 個百分點（乘法疊加）', () => {
    const after = ignoreDefenseAfterSwap(95.52, [30, 30], [30])
    expect(after).toBeLessThan(95.52)
    expect(after).toBeCloseTo(93.6, 1)
  })
})
