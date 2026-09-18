import { describe, expect, it } from 'vitest'
import { buildShare, parseShare, shareFileName } from '@/app/core/share'
import type { CharacterRecord } from '@/app/stores/game'

const record = (name: string): CharacterRecord =>
  ({
    name,
    world: '測試世界',
    sources: { job: '主教', level: 283, stat: [] },
    items: [],
    worn: {},
    sets: { set1: {}, set2: {}, set3: {} },
  }) as unknown as CharacterRecord

describe('匯出', () => {
  it('只有角色資料 —— 不是把 localStorage 整包倒出來，所以 API Key 帶不出去', () => {
    const file = buildShare([record('甲')], '0.1.0')
    expect(Object.keys(file).sort()).toEqual([
      'app',
      'characters',
      'exportedAt',
      'format',
      'version',
    ])
    expect(JSON.stringify(file)).not.toContain('mbNexonApiKey')
  })

  it('匯出的是一份快照：之後再改角色不會回頭動到它', () => {
    const source = record('甲')
    const file = buildShare([source], '0.1.0')
    source.world = '改掉了'
    expect(file.characters[0].world).toBe('測試世界')
  })

  it('檔名帶角色名與時間，不能當檔名的字元換掉', () => {
    expect(shareFileName('甲/乙', new Date(2026, 8, 18, 4, 12))).toBe(
      'MapleOfBuilding-甲_乙-20260918-0412.json',
    )
  })
})

describe('匯入', () => {
  it('匯出的檔案讀得回來', () => {
    const text = JSON.stringify(buildShare([record('甲'), record('乙')], '0.1.0'))
    const result = parseShare(text)
    expect(result.ok && result.file.characters.map((c) => c.name)).toEqual(['甲', '乙'])
  })

  it('不是我們的檔案就拒絕，而且講得出原因', () => {
    expect(parseShare('not json')).toEqual({ ok: false, reason: '這不是 JSON 檔。' })
    expect(parseShare('{"keys":{"mbNexonApiKey":"x"}}').ok).toBe(false)
  })

  it('比較新的版本匯出的：請對方更新，不要硬讀', () => {
    const text = JSON.stringify({ ...buildShare([record('甲')], '9.9.9'), version: 99 })
    const result = parseShare(text)
    expect(result.ok).toBe(false)
  })

  it('殘缺的角色紀錄跳過，其他照樣匯入', () => {
    const file = buildShare([record('甲')], '0.1.0')
    const text = JSON.stringify({ ...file, characters: [...file.characters, { name: '壞的' }] })
    const result = parseShare(text)
    expect(result.ok && result.file.characters).toHaveLength(1)
  })

  it('整個檔案沒有可用的角色就是失敗', () => {
    const text = JSON.stringify({ ...buildShare([], '0.1.0') })
    expect(parseShare(text).ok).toBe(false)
  })
})
