import { describe, expect, it } from 'vitest'
import { auditItems, equipmentDetail, setCountMismatches } from '@/app/core/detail'
import { emptySource } from '@/building/core/baseline'
import { cashBaseline } from '@/building/core/baselineExtra'
import { aggregateEquipment, breakdownEquipment } from '@/building/core/equipmentDelta'
import { fromApiItem } from '@/building/core/gearAdapters'
import { wornCashItems } from '@/building/services/nexonApi'
import type { CashItem, EquipmentItem, SetEffectEntry } from '@/building/services/nexonApi'

/**
 * 285 級陰陽師的實際案例（2026-09-18）。同步後四項對不上，逐項查出來是：
 *   BOSS −15、魔攻 −40：創世陰陽扇沒被認成永恆套裝的武器（只認得「創世長杖」）
 *   LUK −112：靈魂武器的烙印「全屬性 +4%」沒有算
 *   魔攻 −20：那因哈特拼圖整組不在對照表裡，件數當成 0
 *   魔攻 −5：時裝戒指帶攻擊力／魔力 +5，時裝端點根本沒撈
 */
const item = (partial: Partial<EquipmentItem> & { item_name: string }): EquipmentItem =>
  ({
    item_equipment_part: '帽子',
    item_equipment_slot: '帽子',
    item_icon: '',
    item_base_option: {},
    item_starforce_option: {},
    item_etc_option: {},
    item_add_option: {},
    item_total_option: {},
    potential_option_1: null,
    potential_option_2: null,
    potential_option_3: null,
    additional_potential_option_1: null,
    additional_potential_option_2: null,
    additional_potential_option_3: null,
    soul_name: null,
    soul_option: null,
    ...partial,
  }) as unknown as EquipmentItem

const FAN = item({
  item_name: '創世陰陽扇',
  item_equipment_part: '扇子',
  item_equipment_slot: '武器',
  item_base_option: { magic_power: '400', boss_damage: '30' },
  item_total_option: { magic_power: '400', boss_damage: '30' },
  potential_option_1: '攻擊Boss怪物時傷害 +35%',
  soul_weapon_option: '全屬性 +4%',
})

const PUZZLE = item({
  item_name: '那因哈特拼圖1',
  item_equipment_part: '拼圖',
  item_equipment_slot: '拼圖1',
  item_base_option: { magic_power: '1' },
  item_total_option: { magic_power: '1' },
})

const SETS: SetEffectEntry[] = [
  {
    set_name: '那因哈特拼圖',
    total_set_count: 12,
    set_effect_info: [
      { set_count: 9, set_option: '魔法攻擊力 +5' },
      { set_count: 12, set_option: '魔法攻擊力 +15' },
    ],
  },
  {
    set_name: '小佛羅拉套組',
    total_set_count: 1,
    set_effect_info: [{ set_count: 1, set_option: '[綻放佛羅拉 Lv.1]技能可使用' }],
  },
]

const input = {
  items: [FAN, PUZZLE].map(fromApiItem),
  setEffects: SETS,
  characterLevel: 285,
}

describe('裝備加總攤成零件', () => {
  const breakdown = breakdownEquipment(input)

  it('總數就是零件加起來 —— 明細跟總數不可能對不上', () => {
    expect(breakdown.total).toEqual(aggregateEquipment(input))
    const boss = breakdown.parts.reduce(
      (sum, p) => sum + Number(p.stats.percent.bossDamage ?? 0),
      0,
    )
    expect(boss).toBe(breakdown.total.percent.bossDamage)
  })

  it('靈魂武器的烙印算進去，而且自己一個零件', () => {
    const soul = breakdown.parts.find((part) => part.kind === 'soul')
    expect(soul?.detail).toBe('全屬性 +4%')
    expect(soul?.stats.percent).toMatchObject({ str: 4, dex: 4, int: 4, luk: 4 })
    expect(breakdown.total.percent.luk).toBe(4)
  })

  it('對照表沒收錄的套裝，件數照 API —— 不然 0 件等於整組效果消失', () => {
    const puzzle = breakdown.sets.find((set) => set.name === '那因哈特拼圖')
    expect(puzzle).toMatchObject({ count: 12, countFrom: 'api', tiersFrom: 'api' })
    const part = breakdown.parts.find((p) => p.kind === 'set' && p.label === '那因哈特拼圖')
    expect(part?.stats.flat.magicPower).toBe(20)
    // 名稱裡就帶著套裝名的成員，不用再列成「不知道屬於哪組」
    expect(breakdown.unknownItems).not.toContain('那因哈特拼圖1')
  })

  it('只給技能的套裝階層不是看不懂的詞條', () => {
    expect(breakdown.total.unrecognized).toEqual([])
  })

  it('道具的份拆得出是哪一層來的', () => {
    const lines = equipmentDetail(breakdown, [], 'bossDamage', 'percent')
    expect(lines).toEqual([
      expect.objectContaining({
        kind: 'item',
        label: '創世陰陽扇',
        value: 65,
        layers: '基底 30 ＋ 潛能 35',
      }),
    ])
  })

  it('寵物、寶石併在「裝備道具」裡，攤開時要列得出來；現金道具是遊戲裡自己一行，不併', () => {
    const cash = emptySource('寵物')
    cash.flat.magicPower = 5
    const own = emptySource('現金道具')
    own.flat.magicPower = 9
    const lines = equipmentDetail(breakdown, [cash, own], 'magicPower', 'flat')
    expect(lines.map((line) => `${line.kind}:${line.label}:${line.value}`)).toEqual([
      'set:那因哈特拼圖:20',
      'other:寵物:5',
      'item:創世陰陽扇:400',
      'item:那因哈特拼圖1:1',
    ])
  })
})

describe('套裝件數跟 API 不一樣時要講', () => {
  it('我們數的跟 API 回報的不同 → 列出來；相同 → 不吵', () => {
    const breakdown = breakdownEquipment({
      items: ['永恆法師帽', '永恆法師長袍', '永恆法師褲', '創世陰陽扇'].map((name) =>
        fromApiItem(item({ item_name: name })),
      ),
      setEffects: [{ set_name: '永恆套裝(法師)', total_set_count: 3, set_effect_info: [] }],
      characterLevel: 285,
    })
    expect(setCountMismatches(breakdown)).toEqual(['永恆套裝(法師)：我們數到 4 件，API 回報 3 件'])
    expect(setCountMismatches(breakdownEquipment(input))).toEqual([])
  })
})

describe('沒收錄的道具什麼時候才值得吵', () => {
  // 道具沒有「屬於哪組套裝」的欄位，但 API 的套裝清單可以當證據：身上只要有一件
  // 某套裝的部件，那一組就會列出來。每一組我們都數得一樣多 → 沒收錄的就是沒套裝的。
  const hats = ['永恆法師帽', '永恆法師長袍', '永恆法師褲']
  const loose = ['永續戒指', '天上的氣息', '混沌貝倫殺手', '費倫圖騰']
  const build = (apiCount: number) =>
    breakdownEquipment({
      items: [...hats, ...loose].map((name) => fromApiItem(item({ item_name: name }))),
      setEffects: [{ set_name: '永恆套裝(法師)', total_set_count: apiCount, set_effect_info: [] }],
      characterLevel: 285,
    })

  it('件數跟 API 一樣：沒收錄的道具就是沒套裝，不列成可疑', () => {
    const breakdown = build(3)
    expect(breakdown.suspectItems).toEqual([])
    // 完整清單還是留著給偵錯頁看
    expect(breakdown.unknownItems).toEqual(expect.arrayContaining(['混沌貝倫殺手', '費倫圖騰']))
  })

  it('API 數得比我們多：少的那件可能就在沒收錄的道具裡', () => {
    expect(build(4).suspectItems).toEqual(expect.arrayContaining(['混沌貝倫殺手', '費倫圖騰']))
  })

  it('API 數得比我們少（它本來就會漏算創世武器）：不是我們少算，不吵', () => {
    expect(build(2).suspectItems).toEqual([])
  })
})

describe('道具盤點', () => {
  it('算了什麼、沒算什麼、哪裡可疑，一件一件講', () => {
    const weird = item({
      item_name: '多了一層的帽子',
      item_base_option: { int: '40' },
      // 總數比四層加起來多 10 —— 有我們不知道的層
      item_total_option: { int: '50' },
      potential_option_1: '攻擊時有3%機率恢復54 HP',
    })
    const fan = { ...FAN, soul_weapon_power_increase: '82' } as EquipmentItem
    const equipment = [fan, weird]
    const audit = auditItems(
      equipment,
      breakdownEquipment({
        items: equipment.map(fromApiItem),
        setEffects: [],
        characterLevel: 285,
      }),
    )

    expect(audit[0].counted).toContain('BOSS +65%')
    expect(audit[0].skipped[0]).toContain('+82')
    expect(audit[0].problems).toEqual([])

    expect(audit[1].counted).toBe('INT +40')
    expect(audit[1].problems.join()).toContain('int +10')
    expect(audit[1].problems.join()).toContain('看不懂的詞條')
  })
})

describe('時裝', () => {
  const ring: CashItem = {
    cash_item_equipment_part: '戒指',
    cash_item_equipment_slot: '戒指1',
    cash_item_name: '愛情加速機器',
    cash_item_icon: '',
    cash_item_option: [
      { option_type: '攻擊力', option_value: '5' },
      { option_type: '魔法攻擊力', option_value: '5' },
    ],
  }

  it('能力值進基本數值；魔攻不會被「攻擊力」三個字誤算成物攻', () => {
    const source = cashBaseline([ring])
    expect(source.flat).toEqual({ attackPower: 5, magicPower: 5 })
    expect(source.unrecognized).toEqual([])
  })

  it('能力值過期的不算', () => {
    const expired = { ...ring, date_option_expire: '2026-01-01T00:00+08:00' }
    expect(cashBaseline([expired], Date.parse('2026-09-18')).flat).toEqual({})
  })

  it('能力值只看基本欄：造型預設只換外觀，蓋不掉帶能力值的時裝', () => {
    const hat = (name: string, stat = false): CashItem => ({
      ...ring,
      cash_item_equipment_slot: '帽子',
      cash_item_name: name,
      cash_item_option: stat ? [{ option_type: 'INT', option_value: '10' }] : [],
    })
    const worn = wornCashItems({
      preset_no: 1,
      cash_item_equipment_base: [hat('究極燃燒王冠', true), ring],
      cash_item_equipment_preset_1: [hat('午夜墨鏡')],
    })
    expect(worn.map((entry) => entry.cash_item_name).sort()).toEqual([
      '愛情加速機器',
      '究極燃燒王冠',
    ])
    expect(wornCashItems(null)).toEqual([])
  })
})
