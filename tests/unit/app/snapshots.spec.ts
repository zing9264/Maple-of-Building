import { describe, expect, it } from 'vitest'
import { emptyCalibration } from '@/app/core/calibration'
import type { AppItem } from '@/app/core/inventory'
import type { CharacterSources } from '@/app/core/model'
import {
  MAX_SNAPSHOTS,
  mergeCharacter,
  onlyActiveSnapshot,
  overflow,
  removeSnapshot,
  switchSnapshot,
  withSnapshots,
  type SnapshotEntry,
} from '@/app/core/snapshots'
import type { CharacterRecord } from '@/app/stores/game'
import type { EquipmentItem } from '@/building/services/nexonApi'

const sources = (power: string): CharacterSources =>
  ({
    job: '陰陽師',
    level: 285,
    stat: [{ stat_name: '戰鬥力', stat_value: power }],
  }) as unknown as CharacterSources

const item = (id: string, kind: AppItem['kind'], name: string): AppItem => ({
  id,
  kind,
  locked: kind === 'worn',
  api: { item_name: name, item_equipment_slot: '戒指1' } as EquipmentItem,
})

/** 帶 buff 的那份正在用；無 buff 的那份凍著 */
function twoSnapshots(): CharacterRecord {
  const buffed = emptyCalibration()
  buffed.skill.damage = '48'
  const clean = emptyCalibration()
  clean.skill.damage = '18'

  return {
    name: '測試角色',
    world: '測試世界',
    image: 'buffed.png',
    fetchedAt: '2026-09-18T02:31:00.000Z',
    presetNo: 1,
    sources: sources('104659951'),
    familiars: { linkSlots: [], entries: [] },
    warnings: [],
    items: [item('worn:戒指1', 'worn', '帶 buff 時的戒指'), item('made:1', 'made', '自製戒指')],
    worn: { 戒指1: 'worn:戒指1' },
    presetMaps: {},
    // 玩家在這一份快照底下排的：SET1 也動過（換成自製戒指）
    sets: { set1: { 戒指1: 'made:1' }, set2: { 戒指1: 'made:1' }, set3: {} },
    famSets: { set1: { summon: 'famx:1' }, set2: {}, set3: {} },
    madeFamiliars: [{ id: 'famx:1', locked: false, name: '自己做的', lines: [] }],
    petSets: { set1: { pet0: 'petx:1' }, set2: {}, set3: {} },
    madePets: [{ id: 'petx:1', locked: false, kind: 'pet', name: '借來的', icon: '', options: [] }],
    souls: [
      { id: 'worn:soul', locked: true, name: '身上的', grade: 7, level: 61, option: '全屬性 +4%' },
      { id: 'soul:x', locked: false, name: '自己做的', grade: 7, level: 61, option: 'INT +15%' },
    ],
    soulId: 'soul:x',
    calibration: buffed,
    dataStamp: { hash: 'B', since: '2026-09-18T02:31:00.000Z' },
    snapshotId: 'snap:b',
    snapshots: [
      {
        id: 'snap:a',
        label: '無 buff',
        since: '2026-09-18T01:44:00.000Z',
        fetchedAt: '2026-09-18T01:44:00.000Z',
        hash: 'A',
        power: 86299497,
        level: 285,
        data: {
          image: 'clean.png',
          fetchedAt: '2026-09-18T01:44:00.000Z',
          presetNo: 1,
          sources: sources('86299497'),
          familiars: { linkSlots: [], entries: [] },
          warnings: [],
          items: [item('worn:戒指1', 'worn', '無 buff 時的戒指')],
          worn: { 戒指1: 'worn:戒指1' },
          presetMaps: {},
          soul: null,
          calibration: clean,
          sets: { set1: { 戒指1: 'worn:戒指1' }, set2: {}, set3: { 戒指1: 'made:1' } },
          famSets: { set1: {}, set2: { summon: 'famx:1' }, set3: {} },
        },
      },
      {
        id: 'snap:b',
        label: '',
        since: '2026-09-18T02:31:00.000Z',
        fetchedAt: '2026-09-18T02:31:00.000Z',
        hash: 'B',
        power: 104659951,
        level: 285,
        data: null,
      },
    ],
  }
}

describe('切快照', () => {
  const next = switchSnapshot(twoSnapshots(), 'snap:a')

  it('官方給的那一半整個換掉', () => {
    expect(next.snapshotId).toBe('snap:a')
    expect(next.image).toBe('clean.png')
    expect(next.sources.stat[0].stat_value).toBe('86299497')
    expect(next.dataStamp).toEqual({ hash: 'A', since: '2026-09-18T01:44:00.000Z' })
    expect(next.items.find((entry) => entry.id === 'worn:戒指1')?.api.item_name).toBe(
      '無 buff 時的戒指',
    )
  })

  it('校正跟著快照走 —— 技能那行是跟那次同步同一個時間點抄的', () => {
    expect(next.calibration.skill.damage).toBe('18')
  })

  it('玩家做出來的東西跟著角色走：自製道具、自己做的萌獸與靈魂都還在', () => {
    expect(next.items.some((entry) => entry.id === 'made:1')).toBe(true)
    expect(next.madeFamiliars.map((entry) => entry.id)).toEqual(['famx:1'])
    expect(next.souls.map((soul) => soul.id)).toEqual(['soul:x'])
    expect(next.soulId).toBe('soul:x')
  })

  it('SET 排了什麼跟著快照走：切過去是那一份當初排的', () => {
    expect(next.sets).toEqual({
      set1: { 戒指1: 'worn:戒指1' },
      set2: {},
      set3: { 戒指1: 'made:1' },
    })
    expect(next.famSets.set2).toEqual({ summon: 'famx:1' })
  })

  it('切走再切回來，排好的 SET 原封不動 —— 連 SET1 也是（實際發生過：整個不見）', () => {
    const original = twoSnapshots()
    const back = switchSnapshot(next, 'snap:b')
    expect(back.sets).toEqual(original.sets)
    expect(back.famSets).toEqual(original.famSets)
    expect(back.petSets).toEqual(original.petSets)
  })

  it('凍著的期間自製道具被刪了：切回來時指到它的格子拿掉，其餘不動', () => {
    const withoutMade = { ...next, items: next.items.filter((entry) => entry.id !== 'made:1') }
    const back = switchSnapshot(withoutMade, 'snap:b')
    expect(back.sets.set1).toEqual({})
    expect(back.famSets.set1).toEqual({ summon: 'famx:1' })
  })

  it('舊的凍結資料沒存 SET：沿用現在的 SET2／3，SET1 換成那一份的身上', () => {
    const record = twoSnapshots()
    const data = record.snapshots[0].data!
    delete data.sets
    delete data.famSets
    const switched = switchSnapshot(record, 'snap:a')
    expect(switched.sets.set1).toEqual({ 戒指1: 'worn:戒指1' })
    expect(switched.sets.set2).toEqual({ 戒指1: 'made:1' })
  })

  it('原本那份凍起來，切回去一模一樣 —— 來回切不能掉資料', () => {
    const frozen = next.snapshots.find((entry) => entry.id === 'snap:b')?.data
    expect(frozen?.image).toBe('buffed.png')
    expect(frozen?.calibration.skill.damage).toBe('48')
    expect(frozen?.soul?.id).toBe('worn:soul')
    expect(next.snapshots.find((entry) => entry.id === 'snap:a')?.data).toBeNull()

    const back = switchSnapshot(next, 'snap:b')
    const original = twoSnapshots()
    expect(back.image).toBe(original.image)
    expect(back.calibration).toEqual(original.calibration)
    expect(back.souls).toEqual(original.souls)
    expect(back.items.map((entry) => entry.id).sort()).toEqual(
      original.items.map((entry) => entry.id).sort(),
    )
  })

  it('切到正在用的那份、或不存在的那份：什麼都不做', () => {
    const record = twoSnapshots()
    expect(switchSnapshot(record, 'snap:b')).toBe(record)
    expect(switchSnapshot(record, 'snap:none')).toBe(record)
  })
})

describe('刪快照', () => {
  it('正在用的那一份不能刪', () => {
    const record = twoSnapshots()
    expect(removeSnapshot(record, 'snap:b')).toBe(record)
    expect(removeSnapshot(record, 'snap:a').snapshots.map((entry) => entry.id)).toEqual(['snap:b'])
  })
})

describe('超過上限', () => {
  const entry = (id: string, since: string, label = ''): SnapshotEntry => ({
    id,
    label,
    since,
    fetchedAt: since,
    hash: id,
    power: 0,
    level: 1,
    data: null,
  })

  it('先丟沒取名字的舊快照；取了名字的與正在用的留著', () => {
    const entries = [
      entry('named-old', '2026-01-01', '無 buff'),
      entry('active-old', '2026-01-02'),
      ...Array.from({ length: MAX_SNAPSHOTS - 1 }, (_, i) => entry(`n${i}`, `2026-02-0${i + 1}`)),
    ]
    expect(entries).toHaveLength(MAX_SNAPSHOTS + 1)
    expect(overflow(entries, 'active-old')).toEqual(['n0'])
  })

  it('沒超過就不丟', () => {
    expect(overflow([entry('a', '2026-01-01')], 'a')).toEqual([])
  })
})

describe('舊存檔', () => {
  it('沒有快照欄位的，把現有那一份當成第一份', () => {
    const legacy = twoSnapshots() as Partial<CharacterRecord>
    delete legacy.snapshots
    delete legacy.snapshotId
    const migrated = withSnapshots(legacy as CharacterRecord)
    expect(migrated.snapshots).toHaveLength(1)
    expect(migrated.snapshots[0]).toMatchObject({
      id: migrated.snapshotId,
      hash: 'B',
      power: 104659951,
      data: null,
    })
  })
})

describe('匯出範圍：只帶現在這份快照', () => {
  it('其他快照不會跟著送出去', () => {
    const only = onlyActiveSnapshot(twoSnapshots())
    expect(only.snapshots.map((entry) => entry.id)).toEqual(['snap:b'])
    expect(JSON.stringify(only)).not.toContain('clean.png')
  })
})

describe('匯入同名角色：併進來，不蓋掉自己的', () => {
  /** 朋友傳來的：同一隻角色、只有一份快照（內容跟我這邊的都不一樣） */
  function fromFriend(): CharacterRecord {
    const friend = onlyActiveSnapshot(twoSnapshots())
    return {
      ...friend,
      image: 'friend.png',
      snapshotId: 'snap:f',
      snapshots: [{ ...friend.snapshots[0], id: 'snap:f', hash: 'F', label: '朋友那邊的' }],
      items: [
        item('worn:戒指1', 'worn', '朋友身上的戒指'),
        item('made:friend', 'made', '朋友做的戒指'),
      ],
      madePets: [
        { id: 'petx:f', locked: false, kind: 'gear', name: '朋友的鑰匙', icon: '', options: [] },
      ],
    }
  }

  const merged = mergeCharacter(twoSnapshots(), fromFriend())

  it('多一份快照，內容是對方那一份的', () => {
    expect(merged.snapshots.map((entry) => entry.id)).toEqual(['snap:a', 'snap:b', 'snap:f'])
    const added = merged.snapshots[2]
    expect(added.label).toBe('朋友那邊的')
    expect(added.data?.image).toBe('friend.png')
    expect(added.data?.items.map((entry) => entry.api.item_name)).toEqual(['朋友身上的戒指'])
  })

  it('我正在用的那一份、SET、校正都不動', () => {
    const mine = twoSnapshots()
    expect(merged.snapshotId).toBe(mine.snapshotId)
    expect(merged.image).toBe(mine.image)
    expect(merged.sets).toEqual(mine.sets)
    expect(merged.calibration).toEqual(mine.calibration)
  })

  it('對方做的道具與寵物裝備補進我的清單；同 id 的以我的為準', () => {
    expect(merged.items.map((entry) => entry.id)).toEqual(
      expect.arrayContaining(['made:1', 'made:friend']),
    )
    expect(merged.madePets.map((entry) => entry.id)).toEqual(['petx:1', 'petx:f'])
  })

  it('切得過去，也切得回來', () => {
    const there = switchSnapshot(merged, 'snap:f')
    expect(there.image).toBe('friend.png')
    expect(switchSnapshot(there, 'snap:b').image).toBe('buffed.png')
  })

  it('內容一樣的快照不重複收', () => {
    const same = fromFriend()
    same.snapshots[0].hash = 'B'
    expect(mergeCharacter(twoSnapshots(), same).snapshots).toHaveLength(2)
  })

  it('快照 id 撞到的話換一個，不會蓋掉我的', () => {
    const clash = fromFriend()
    clash.snapshotId = 'snap:a'
    clash.snapshots[0].id = 'snap:a'
    const result = mergeCharacter(twoSnapshots(), clash)
    expect(result.snapshots).toHaveLength(3)
    expect(new Set(result.snapshots.map((entry) => entry.id)).size).toBe(3)
    expect(result.snapshots[0].data?.image).toBe('clean.png')
  })
})
