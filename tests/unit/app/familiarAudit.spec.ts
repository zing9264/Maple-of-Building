import { describe, expect, it } from 'vitest'
import { auditFamiliars } from '@/app/core/detail'
import { familiarBaseline } from '@/building/core/baseline'
import { familiarsFromApi } from '@/building/core/familiarImport'
import { summarize } from '@/building/stores/familiar'
import type { FamiliarData, FamiliarEntry } from '@/building/services/nexonApi'

/**
 * 285 級陰陽師的實際回應（2026-09-18）。羈絆格上的綠海馬 familiar_state 是 linked
 * 而不是 registered，原本整隻被篩掉 —— INT 8% 不見，畫面上沒有任何跡象。
 */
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

const SEAHORSE = entry({
  familiar_name: '綠海馬',
  familiar_state: 'linked',
  slot_id: '1',
  option: [
    { option_no: 1, option_name: '依照被動技能來增加', option_value: '2' },
    { option_no: 2, option_name: 'INT (%)', option_value: '4' },
    { option_no: 3, option_name: 'INT (%)', option_value: '4' },
  ],
})
const RUBY = entry({
  familiar_name: '紅寶',
  summoned_flag: 'true',
  option: [{ option_no: 1, option_name: '最終傷害 (%)', option_value: '20' }],
})
const BENCHED = entry({
  familiar_name: '木妖',
  option: [{ option_no: 1, option_name: '全屬性', option_value: '4' }],
})

const data = (active = 'true'): FamiliarData => ({
  linkSlots: [{ slot_id: '1', familiar_name: '綠海馬', active_flag: active }],
  entries: [SEAHORSE, BENCHED, RUBY],
})

describe('羈絆萌獸要收得進來', () => {
  const imported = familiarsFromApi(data())

  it('state 是 linked 的也算登錄過，而且放在羈絆位', () => {
    expect(imported.find((item) => item.name === '綠海馬')?.slot).toBe('bond')
    expect(imported.find((item) => item.name === '紅寶')?.slot).toBe('summon')
    expect(imported.find((item) => item.name === '木妖')?.slot).toBeNull()
  })

  it('INT% 4+4 進得了基準的 ％ 數值', () => {
    const totals = summarize(imported.filter((item) => item.slot !== null))
    expect(totals.statPercent.int).toBe(8)
    const source = familiarBaseline(0, 0, totals.finalDamageTotal, totals.statPercent)
    expect(source.percent.int).toBe(8)
    expect(source.percent.luk).toBeUndefined()
  })

  it('羈絆格過期了，掛在上面的萌獸不生效', () => {
    const expired = familiarsFromApi(data('false'))
    expect(expired.find((item) => item.name === '綠海馬')?.slot).toBeNull()
  })
})

describe('從 API 那一邊往回對', () => {
  it('API 說上場、我們沒算 → 要講出來（這次的 bug 就是這樣漏掉的）', () => {
    const audit = auditFamiliars(data(), new Map([['紅寶', 'summon']]))
    const seahorse = audit.find((item) => item.name === '綠海馬')
    expect(seahorse?.place).toBe('羈絆 第 1 格')
    expect(seahorse?.problems).toEqual(['API 說牠上場了，但我們沒有算進去'])
    expect(audit.find((item) => item.name === '紅寶')?.problems).toEqual([])
  })

  it('都算到了就沒有問題，而且列得出算了什麼', () => {
    const audit = auditFamiliars(
      data(),
      new Map([
        ['紅寶', 'summon'],
        ['綠海馬', 'bond'],
      ]),
    )
    expect(audit.flatMap((item) => item.problems)).toEqual([])
    expect(audit.find((item) => item.name === '綠海馬')?.counted).toBe('INT% 4、INT% 4')
    // 上場的排前面
    expect(audit[audit.length - 1].name).toBe('木妖')
  })

  it('羈絆格上有名字、清單裡卻沒有牠的詞條 → 沒辦法算，要講', () => {
    const audit = auditFamiliars({ ...data(), entries: [RUBY] }, new Map([['紅寶', 'summon']]))
    expect(audit.find((item) => item.name === '綠海馬')?.problems[0]).toContain('沒有牠的詞條')
  })
})
