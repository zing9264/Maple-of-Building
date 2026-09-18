import { describe, expect, it } from 'vitest'
import { combineBaselines, rebuildPanelValue } from '@/building/core/baseline'
import {
  abilityBaseline,
  championBaseline,
  hexaBaseline,
  mentorBaseline,
  skillBaseline,
  titleBaseline,
  unionArtifactBaseline,
  unionRaiderBaseline,
} from '@/building/core/baselineExtra'
import type { StatSlots } from '@/building/core/powerDelta'
import type { HexaStatCore, TitleInfo } from '@/building/services/nexonApi'
import fixture from './fixtures/baseline-extra.json'

/**
 * 輸入是 284 級主教的真實 API 回應，預期值是**同一天遊戲屬性視窗提示框上的數字**，
 * 六張提示框（INT／LUK／魔法攻擊力／傷害／BOSS／爆傷）逐行對過。
 *
 * 這組測試存在的理由：面板總數對得上不代表拆得對。總數直接取自 API 的項目永遠
 * 對得上，錯只會出現在換裝差值裡 —— 只有逐行對提示框才驗得到「拆」這一步。
 */

const SLOTS: StatSlots = { main: 'int', sub: 'luk', attack: 'magicPower' }
const HEXA = fixture.hexa as HexaStatCore[]
const TITLE = fixture.title as TitleInfo

describe('聯盟戰地攻擊隊', () => {
  const source = unionRaiderBaseline(fixture.raiderStat, fixture.occupiedStat)

  it('佔領格的主屬性進基本數值：INT 25、LUK 5', () => {
    expect(source.flat.int).toBe(25)
    expect(source.flat.luk).toBe(5)
  })

  it('隊員效果的主屬性進％未套用：INT 680、LUK 440', () => {
    // INT：100 + 80×6 + 100；LUK：80×5 + 「STR、DEX、LUK 40」的 40
    expect(source.noApply.int).toBe(680)
    expect(source.noApply.luk).toBe(440)
  })

  it('「增加STR、DEX、LUK 40」三項都要加到', () => {
    // STR 80 有兩條、DEX 80 有三條，再各加多屬性那條的 40
    expect(source.noApply.str).toBe(80 * 2 + 40)
    expect(source.noApply.dex).toBe(80 * 3 + 40)
  })

  it('魔力 15 列在魔法攻擊力的基本數值', () => {
    expect(source.flat.magicPower).toBe(15)
    expect(source.flat.attackPower).toBeUndefined()
  })

  it('BOSS 50（佔領 40 + 隊員 5+5）、爆傷 36（佔領 20 + 隊員 5+5+6）', () => {
    expect(source.percent.bossDamage).toBe(50)
    expect(source.percent.critDamage).toBe(36)
  })

  it('「攻擊時20%的機率來增加傷害16%」是條件觸發，不能算進傷害', () => {
    // 遊戲的傷害提示框裡沒有聯盟戰地攻擊隊這一行
    expect(source.percent.damage).toBeUndefined()
  })

  it('與戰鬥力無關的效果略過，但不當成看不懂', () => {
    expect(source.unrecognized).toEqual([])
  })
})

describe('聯盟神器', () => {
  const source = unionArtifactBaseline(fixture.artifactEffects)

  it('全屬性 75 攤到四項，進基本數值', () => {
    expect(source.flat.int).toBe(75)
    expect(source.flat.luk).toBe(75)
    expect(source.flat.str).toBe(75)
    expect(source.flat.dex).toBe(75)
  })

  it('「攻擊力增加30、魔力增加30」兩邊各 30', () => {
    expect(source.flat.attackPower).toBe(30)
    expect(source.flat.magicPower).toBe(30)
  })

  it('傷害 15、BOSS 15、爆傷 4 —— 三個都含「傷害」兩個字，不能互相吃掉', () => {
    expect(source.percent.damage).toBe(15)
    expect(source.percent.bossDamage).toBe(15)
    expect(source.percent.critDamage).toBe(4)
  })

  it('只對特定技能生效的傷害不進戰鬥力，也不算看不懂', () => {
    // 實際出現過：玩家換了神器效果之後冒出這一條
    const source = unionArtifactBaseline(['終極攻擊類技能的傷害增加3%'])
    expect(source.percent.damage).toBeUndefined()
    expect(source.unrecognized).toEqual([])
  })

  it('無視防禦、爆擊機率、掉寶那些不進戰鬥力', () => {
    expect(source.unrecognized).toEqual([])
  })
})

describe('冠軍徽章', () => {
  const source = championBaseline(fixture.championBadge)

  it('全屬性 20；後半句的最大HP/MP 不能被當成屬性', () => {
    expect(source.flat.int).toBe(20)
    expect(source.flat.luk).toBe(20)
  })

  it('「攻擊力/魔力增加 10」兩邊各 10', () => {
    expect(source.flat.attackPower).toBe(10)
    expect(source.flat.magicPower).toBe(10)
  })
})

describe('內在潛能（提示框裡叫「能力」）', () => {
  const source = abilityBaseline(fixture.ability)

  it('BOSS 18', () => {
    expect(source.percent.bossDamage).toBe(18)
  })

  it('「攻擊陷入狀態異常的對象時，傷害增加7%」是條件句，不能算進傷害', () => {
    expect(source.percent.damage).toBeUndefined()
    expect(source.unrecognized).toEqual([])
  })
})

describe('稱號', () => {
  it('VIP銀牌：全屬性 6、攻擊力與魔法攻擊力各 4，來源名稱用稱號的名字', () => {
    const source = titleBaseline(TITLE)
    expect(source.label).toBe('VIP銀牌')
    expect(source.flat.int).toBe(6)
    expect(source.flat.luk).toBe(6)
    expect(source.flat.attackPower).toBe(4)
    expect(source.flat.magicPower).toBe(4)
    expect(source.unrecognized).toEqual([])
  })

  it('「魔法攻擊力」裡有「攻擊力」三個字，只有魔攻的稱號不能算到物攻', () => {
    const source = titleBaseline({ ...TITLE, title_description: '魔法攻擊力 +9' })
    expect(source.flat.magicPower).toBe(9)
    expect(source.flat.attackPower).toBeUndefined()
  })

  it('效果過期的稱號只剩外觀，不能算', () => {
    const expired = { ...TITLE, date_option_expire: '2026-01-01T00:00+08:00' }
    const source = titleBaseline(expired, new Date('2026-09-17T00:00:00+08:00'))
    expect(source.flat.int).toBeUndefined()
  })

  it('還沒過期的照算', () => {
    const active = { ...TITLE, date_option_expire: '2027-01-01T00:00+08:00' }
    const source = titleBaseline(active, new Date('2026-09-17T00:00:00+08:00'))
    expect(source.flat.int).toBe(6)
  })

  it('沒穿稱號就是空來源', () => {
    expect(titleBaseline(null).flat).toEqual({})
  })
})

describe('HEXA能力值', () => {
  const source = hexaBaseline(HEXA, 'int')

  it('主屬性 1900：主槽 Lv5 = 600，副槽 Lv6 + Lv7 = 600 + 700，進％未套用', () => {
    expect(source.noApply.int).toBe(1900)
    expect(source.flat.int).toBeUndefined()
  })

  it('BOSS 31：主槽 Lv8 = 13，副槽 Lv8 + Lv10 = 18', () => {
    expect(source.percent.bossDamage).toBe(31)
  })

  it('爆傷 6.30：主槽 Lv6 = 2.80，副槽 Lv5 + Lv5 = 3.50', () => {
    expect(source.percent.critDamage).toBe(6.3)
  })

  it('沒收錄的屬性名稱要回報，不能當作沒有', () => {
    const odd = hexaBaseline([{ ...HEXA[0], main_stat_name: '新屬性增加' }], 'int')
    expect(odd.unrecognized).toHaveLength(1)
  })
})

describe('拼回遊戲的［套用中的數值］', () => {
  // 這幾個是既有來源算出來的（已在別的測試涵蓋），直接用提示框上的數字
  const auto = {
    label: '既有來源',
    flat: { int: 1438 + 3920, luk: 4 + 3123, magicPower: 3578 + 315 + 15 },
    percent: { int: 626, luk: 143, magicPower: 62 + 14 },
    noApply: { int: 2650 + 23900 + 150 },
    unrecognized: [],
  }
  const manual = {
    mainSkillFlat: '432',
    mainSkillPercent: '10',
    subSkillFlat: '157',
    subSkillPercent: '10',
    atkSkillFlat: '297',
    mentorAtk: '5',
  }
  const total = combineBaselines([
    auto,
    unionRaiderBaseline(fixture.raiderStat, fixture.occupiedStat),
    unionArtifactBaseline(fixture.artifactEffects),
    championBaseline(fixture.championBadge),
    abilityBaseline(fixture.ability),
    titleBaseline(TITLE),
    hexaBaseline(HEXA, 'int'),
    skillBaseline(manual, SLOTS),
    mentorBaseline(manual, SLOTS),
  ])

  it('INT：基本數值 5916、% 636、％未套用 29280 → 面板 72,821', () => {
    expect(total.flat.int).toBe(5916)
    expect(total.percent.int).toBe(636)
    expect(total.noApply.int).toBe(29280)
    expect(rebuildPanelValue(5916, 636, 29280)).toBe(72821)
  })

  it('LUK：基本數值 3390、% 153、％未套用 440 → 面板 9,016', () => {
    expect(total.flat.luk).toBe(3390)
    expect(total.percent.luk).toBe(153)
    expect(total.noApply.luk).toBe(440)
    expect(rebuildPanelValue(3390, 153, 440)).toBe(9016)
  })

  it('魔法攻擊力：基本數值 4269、% 76 → 面板 7,513', () => {
    expect(total.flat.magicPower).toBe(4269)
    expect(total.percent.magicPower).toBe(76)
    expect(rebuildPanelValue(4269, 76, 0)).toBe(7513)
  })

  /**
   * API 的面板值是即時的、含同步當下身上的 buff（實測一小時內 BOSS 449 → 464）。
   * 所以傷害類也要能從零件拼出來，不能只靠面板。
   */
  it('傷害類從零件加總：BOSS 449、爆傷 91.3、傷害 71', () => {
    const dmgManual = {
      ...manual,
      damageSkill: '10',
      bossDamageSkill: '34',
      critDamageSkill: '20',
      mentorBossDmg: '5',
    }
    const withDamage = combineBaselines([
      // 裝備與極限屬性：提示框上的數字
      {
        label: '既有來源',
        flat: {},
        noApply: {},
        unrecognized: [],
        percent: { damage: 4 + 42, bossDamage: 253 + 43, critDamage: 13 + 12 },
      },
      unionRaiderBaseline(fixture.raiderStat, fixture.occupiedStat),
      unionArtifactBaseline(fixture.artifactEffects),
      abilityBaseline(fixture.ability),
      hexaBaseline(HEXA, 'int'),
      skillBaseline(dmgManual, SLOTS),
      mentorBaseline(dmgManual, SLOTS),
    ])
    expect(withDamage.percent.bossDamage).toBe(449)
    expect(withDamage.percent.critDamage).toBeCloseTo(91.3, 5)
    expect(withDamage.percent.damage).toBe(71)
  })

  it('沒填技能時，基本數值剛好少掉技能那一行', () => {
    const blank = combineBaselines([
      auto,
      unionRaiderBaseline(fixture.raiderStat, fixture.occupiedStat),
      unionArtifactBaseline(fixture.artifactEffects),
      championBaseline(fixture.championBadge),
      titleBaseline(TITLE),
      skillBaseline({}, SLOTS),
    ])
    expect(blank.flat.int).toBe(5916 - 432)
  })
})
