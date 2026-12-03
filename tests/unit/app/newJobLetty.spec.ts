// 新職業蕾媞（2026-12-04）。一個新職業上線，要動到的不只是職業表：
//   職業表    沒收錄的話模型直接不算（寧可說「認不得」，也不要當成 STR 戰士算錯）
//   副武器    API 對新的副武器種類回 "(Unknown)" —— 沒處理的話會被當成主武器
//   套裝      新武器沒收錄進套裝對照表，該套件數就少算一件
import { describe, expect, it } from 'vitest'
import { getJobByName, getJobStatLabelsByName } from '@/data/jobs'
import { jobCategoryFromMainStat } from '@/building/core/starforce'
import { isWeaponPart } from '@/building/data/equipSlots'
import { subcategoryOf } from '@/building/data/partSubcategory'
import { countSetPieces, isLuckyWeapon } from '@/building/data/equipmentSets'
import { normalizePart } from '@/app/core/inventory'
import type { EquipmentItem } from '@/building/services/nexonApi'

describe('職業表', () => {
  it('認得蕾媞，而且是 INT／LUK 的法師', () => {
    expect(getJobByName('蕾媞')?.name).toBe('蕾媞')
    expect(getJobStatLabelsByName('蕾媞')).toMatchObject({ main: 'INT', sub: 'LUK' })
    expect(jobCategoryFromMainStat(getJobStatLabelsByName('蕾媞').main)).toBe('magician')
  })

  it('打成「蕾緹」也認得', () => {
    expect(getJobByName('蕾緹')?.name).toBe('蕾媞')
  })
})

describe('API 回 (Unknown) 的副武器', () => {
  const quill = {
    item_name: '諾克斯魔法羽毛筆',
    item_equipment_part: '(Unknown)',
    item_equipment_slot: '輔助武器',
  } as EquipmentItem

  it('照欄位補成副武器，不再被當成主武器', () => {
    const fixed = normalizePart(quill)
    expect(fixed.item_equipment_part).toBe('輔助武器')
    expect(isWeaponPart(fixed.item_equipment_part)).toBe(false)
    expect(subcategoryOf(fixed.item_equipment_part, fixed.item_name)).toBe('secondary-weapon')
  })

  it('沒修之前確實會被當成主武器（這就是要修的）', () => {
    expect(isWeaponPart('(Unknown)')).toBe(true)
  })

  it('主武器欄位的 (Unknown) 不動 —— 當主武器本來就對', () => {
    const weapon = { ...quill, item_equipment_slot: '武器' } as EquipmentItem
    expect(normalizePart(weapon).item_equipment_part).toBe('(Unknown)')
  })
})

describe('祕卷', () => {
  it('API 回「太刀」的祕卷改成祕卷，而且是單手武器', async () => {
    const { scrollTargetsFor } = await import('@/app/core/scrolls')
    const tome = normalizePart({
      item_name: '神祕冥界幽靈祕卷',
      item_equipment_part: '太刀',
      item_equipment_slot: '武器',
    } as EquipmentItem)
    expect(tome.item_equipment_part).toBe('祕卷')
    expect(scrollTargetsFor(tome.item_equipment_part).targets).toEqual(['weapon1h'])
  })

  it('劍豪真的太刀不動', () => {
    const katana = {
      item_name: '神祕冥界幽靈刀',
      item_equipment_part: '太刀',
      item_equipment_slot: '武器',
    } as EquipmentItem
    expect(normalizePart(katana)).toBe(katana)
  })
})

describe('套裝', () => {
  it('神祕冥界幽靈祕卷算一件神祕冥界套裝(法師)', () => {
    const { counts, unknownItems } = countSetPieces(['神祕冥界幽靈祕卷'])
    expect(counts['神祕冥界套裝(法師)']).toBe(1)
    expect(unknownItems).toEqual([])
  })
})

describe('挑戰者伺服器的圖騰不是命運武器', () => {
  it('名字有「的」就不是武器', () => {
    expect(isLuckyWeapon('命運挑戰者的圖騰')).toBe(false)
    expect(isLuckyWeapon('創世的胸章')).toBe(false)
    expect(isLuckyWeapon('命運長杖')).toBe(true)
    expect(isLuckyWeapon('命運之劍')).toBe(true)
    expect(isLuckyWeapon('創世陰陽扇')).toBe(true)
  })

  it('蕾媞實際穿的：航海師 4 件，不會因為圖騰變 5 件', () => {
    const { counts } = countSetPieces([
      '航海師法師鞋',
      '航海師法師手套',
      '航海師法師斗篷',
      '航海師法師護肩',
      '命運挑戰者的圖騰',
    ])
    expect(counts['航海師套裝(法師)']).toBe(4)
    expect(counts['永恆套裝(法師)']).toBeUndefined()
  })
})

describe('挑戰者伺服器的活動技能預設', () => {
  it('四項都在，而且只填會進戰鬥力的欄位', async () => {
    const { EVENT_PRESETS, activeEventTotals } = await import('@/app/core/calibration')
    const names = EVENT_PRESETS.map((p) => p.name)
    expect(names).toEqual(['挑戰者', '燃燒BEYOND', '訓練日記', 'OVERDRIVE力量提升'])
    // 2026-12-10 全部還沒過期：BOSS 70+20+15+20、攻擊 80+30+10、全屬 100+30+10、爆傷 40
    const events = EVENT_PRESETS.map((p, i) => ({ id: String(i), ...p }))
    expect(activeEventTotals(events, new Date('2026-12-10T12:00:00'))).toEqual({
      atk: 120,
      allStat: 140,
      bossDamage: 125,
      critDamage: 40,
    })
    // OVERDRIVE 12/15 到期之後少 BOSS 20
    expect(activeEventTotals(events, new Date('2026-12-16T12:00:00')).bossDamage).toBe(105)
  })
})

describe('基底庫：蕾媞的武器與副武器', () => {
  it('祕卷三把都在、部位是祕卷（不是 API 回的太刀），製作台挑武器時列得出來', async () => {
    const { BASES, basesFor } = await import('@/app/core/bases')
    const tomes = BASES.filter((b) => b.name.endsWith('祕卷'))
    expect(tomes.map((b) => b.name).sort()).toEqual(
      ['夫尼爾祕卷', '神祕冥界幽靈祕卷', '航海師祕卷'].sort(),
    )
    expect(new Set(tomes.map((b) => b.part))).toEqual(new Set(['祕卷']))
    const picked = basesFor({ slot: '武器', job: 'magician', minLevel: 0, samePart: '祕卷' })
    expect(picked.map((b) => b.name)).toContain('神祕冥界幽靈祕卷')
    expect(picked.every((b) => b.part === '祕卷')).toBe(true)
  })

  it('魔法羽毛筆是副武器，挑副武器時列得出來、挑主武器時不會混進去', async () => {
    const { BASES, basesFor } = await import('@/app/core/bases')
    const quills = BASES.filter((b) => b.name.endsWith('魔法羽毛筆'))
    expect(quills.length).toBeGreaterThanOrEqual(2)
    expect(new Set(quills.map((b) => b.part))).toEqual(new Set(['輔助武器']))
    const sub = basesFor({ slot: '輔助武器', job: 'magician', minLevel: 0 }).map((b) => b.name)
    expect(sub).toContain('諾克斯魔法羽毛筆')
    const main = basesFor({ slot: '武器', job: 'magician', minLevel: 0 }).map((b) => b.name)
    expect(main).not.toContain('諾克斯魔法羽毛筆')
  })

  it('基底庫裡不再有 API 回錯的部位', async () => {
    const { BASES } = await import('@/app/core/bases')
    expect(BASES.filter((b) => b.part === '(Unknown)' || !b.part).map((b) => b.name)).toEqual([])
  })

  it('主武器回 (Unknown) 的照名稱結尾認（記憶長杖優先於長杖）', () => {
    const staff = normalizePart({
      item_name: '航海師記憶長杖',
      item_equipment_part: '(Unknown)',
      item_equipment_slot: '武器',
    } as EquipmentItem)
    expect(staff.item_equipment_part).toBe('記憶長杖')
  })
})
