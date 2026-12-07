import { describe, expect, it } from 'vitest'
import { attackOf, skillAddBack } from '@/app/core/skillAddBack'
import {
  barrierLinesOf,
  barrierRows,
  emptyCalibration,
  jobStatsOf,
  toManualInput,
} from '@/app/core/calibration'

// 兩份都是 /character/skill?character_skill_grade=0 的實際回應（2026-12-07），只留相關的幾條
const BISHOP = [
  { name: '英雄的回響', level: 1, effect: '消耗30MP，使攻擊力、魔力增加4%，持續2400秒' },
  { name: '精靈的祝福', level: 20, effect: '攻擊力20、魔力20增加' },
  { name: '女皇的祝福', level: 30, effect: '攻擊力30、魔力30增加' },
  {
    name: '聯盟的意志',
    level: 1,
    effect: '力量5、敏捷 5、智慧 5、幸運 5、攻擊力 5、魔力 5永久增加',
  },
  { name: '滴答滴答童話時間Lv.1', level: 1, effect: '攻擊力增加8、魔力增加8' },
  { name: '滴答滴答童話時間Lv.2', level: 1, effect: '攻擊力增加10、魔力增加10' },
  { name: '滴答滴答童話時間Lv.3', level: 1, effect: '攻擊力增加18、魔力增加18' },
]

// 寵物是活動送的（不是 P寵），女皇／精靈都 0 級
const LETTY = [
  { name: '精靈的祝福', level: 0, effect: '' },
  { name: '女皇的祝福', level: 0, effect: '' },
  {
    name: '聯盟的意志',
    level: 1,
    effect: '永久增加力量 5、敏捷 5、智力 5、幸運 5、攻擊力 5、魔力 5',
  },
  { name: '召喚結界核心', level: 1, effect: '召喚已裝備的結界核心持續2秒。\n冷卻時間5秒。' },
]

describe('0 轉技能裡要加回戰鬥力的兩項', () => {
  it('效果文字兩種寫法都讀得到攻擊力', () => {
    expect(attackOf('攻擊力30、魔力30增加')).toBe(30)
    expect(attackOf('攻擊力增加18、魔力增加18')).toBe(18)
    expect(attackOf('冷卻時間5秒')).toBe(0)
  })

  it('女皇與精靈只取較高的；童話時間三階累加成 36', () => {
    expect(skillAddBack(BISHOP)).toEqual({
      empress: 30,
      empressFrom: '女皇的祝福',
      petSet: 36,
      petSetFrom: ['Lv.1', 'Lv.2', 'Lv.3'],
    })
  })

  it('沒學女皇、寵物不是 P寵 → 兩項都是 0，不再照寵物隻數猜', () => {
    expect(skillAddBack(LETTY)).toEqual({
      empress: 0,
      empressFrom: '',
      petSet: 0,
      petSetFrom: [],
    })
  })

  it('聯盟的意志不算進來（它跟技能行一起扣掉）', () => {
    expect(skillAddBack(LETTY.filter((skill) => skill.name === '聯盟的意志'))?.empress).toBe(0)
  })

  it('舊存檔沒有技能資料 → null（畫面要說「不知道」，不是 0）', () => {
    expect(skillAddBack(undefined)).toBeNull()
  })
})

describe('可疑的結界：照核心視窗逐條抄，程式判斷算進哪裡', () => {
  const mage = jobStatsOf('主教')
  const warrior = jobStatsOf('重砲指揮官')

  it('法師的核心（實際這一顆）四條全部算進去', () => {
    const calibration = emptyCalibration()
    calibration.barrierLines = [
      { stat: 'INT', value: '65' },
      { stat: 'LUK', value: '65' },
      { stat: '魔力', value: '42' },
      { stat: 'INT%', value: '22' },
    ]
    expect(toManualInput(calibration, new Date(), mage)).toMatchObject({
      barrierMainStat: '65',
      barrierSubStat: '65',
      barrierAtk: '42',
      barrierMainStatPercent: '22',
    })
  })

  it('同一顆 INT／LUK 核心給戰士 → 一條都不算，而且說得出原因', () => {
    const lines = [
      { stat: 'INT', value: '65' },
      { stat: '魔力', value: '42' },
      { stat: 'INT%', value: '22' },
    ] as const
    const rows = barrierRows([...lines], warrior)
    expect(rows.map((row) => row.target)).toEqual([null, null, null])
    expect(rows[1].reason).toContain('攻擊力')
    const calibration = emptyCalibration()
    calibration.barrierLines = [...lines]
    expect(toManualInput(calibration, new Date(), warrior).barrierMainStat).toBe('')
  })

  it('副屬 % 公式沒有這一格 → 不算，但不安靜丟掉', () => {
    const [row] = barrierRows([{ stat: 'LUK%', value: '10' }], mage)
    expect(row.target).toBeNull()
    expect(row.reason).toContain('副屬 %')
  })

  it('認不得的職業不猜 STR／DEX', () => {
    expect(jobStatsOf('不存在的職業')).toBeNull()
    expect(barrierRows([{ stat: 'STR', value: '10' }], null)[0].target).toBeNull()
  })

  it('舊格式（主屬／副屬／攻擊／主屬% 四格）照職業轉回屬性名稱', () => {
    const calibration = emptyCalibration()
    delete calibration.barrierLines
    calibration.barrier = { main: '65', sub: '65', atk: '42', mainPercent: '22' }
    expect(barrierLinesOf(calibration, mage)).toEqual([
      { stat: 'INT', value: '65' },
      { stat: 'LUK', value: '65' },
      { stat: '魔力', value: '42' },
      { stat: 'INT%', value: '22' },
    ])
  })

  it('舊存檔什麼都沒有也不會壞', () => {
    const calibration = emptyCalibration()
    delete calibration.barrierLines
    expect(toManualInput(calibration, new Date(), mage).barrierAtk).toBe('')
  })
})
