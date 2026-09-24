import { describe, expect, it } from 'vitest'
import {
  buildItem,
  defaultSlot,
  flameOption,
  layerRules,
  recipeFromBase,
  recipeFromItem,
  withStars,
  type ItemBase,
  type Recipe,
} from '@/app/core/recipe'
import type { EquipmentItem } from '@/building/services/nexonApi'

/**
 * 同步回來的真實道具（284 級主教的手套），四層數值照 API 原樣。
 * 星火是一組廢屬：STR 22、全屬性 3% —— 正好用來驗「沒動過的層要原封不動」。
 */
const GLOVE = {
  item_equipment_part: '手套',
  item_equipment_slot: '手套',
  item_name: '神祕冥界幽靈魔導士手套',
  item_icon: 'https://example.invalid/glove.png',
  item_base_option: {
    int: '40',
    luk: '40',
    magic_power: '9',
    armor: '250',
    base_equipment_level: 200,
  },
  item_starforce_option: {
    int: '70',
    luk: '70',
    attack_power: '25',
    magic_power: '32',
    armor: '334',
  },
  item_etc_option: { magic_power: '32' },
  item_add_option: { str: '22', dex: '6', int: '6', attack_power: '1', all_stat: '3' },
  item_total_option: {
    str: '22',
    dex: '6',
    int: '116',
    luk: '110',
    attack_power: '26',
    magic_power: '73',
    armor: '584',
    all_stat: '3',
  },
  starforce: '17',
  scroll_upgrade: '8',
  scroll_upgradeable_count: '0',
  cuttable_count: '0',
  golden_hammer_flag: '',
  potential_option_grade: '傳說',
  potential_option_1: 'INT +13%',
  potential_option_2: '全屬性 +10%',
  potential_option_3: 'LUK +10%',
  additional_potential_option_grade: '稀有',
  additional_potential_option_1: '魔法攻擊力 +12',
  additional_potential_option_2: 'INT +15',
  additional_potential_option_3: null,
  soul_name: null,
  soul_option: null,
} as unknown as EquipmentItem

describe('成品 → 配方 → 成品', () => {
  const recipe = recipeFromItem(GLOVE)

  it('拆得回各層', () => {
    expect(recipe.level).toBe(200)
    expect(recipe.base).toEqual({ int: 40, luk: 40, magicPower: 9, armor: 250 })
    expect(recipe.scroll).toEqual({ used: 8, total: 8, stats: { magicPower: 32 } })
    expect(recipe.star.count).toBe(17)
    expect(recipe.potential).toEqual({
      rank: 'legendary',
      lines: ['INT +13%', '全屬性 +10%', 'LUK +10%'],
    })
    expect(recipe.additional.rank).toBe('epic')
    expect(recipe.additional.lines).toHaveLength(2)
  })

  it('什麼都沒改，重建出來的總數值跟原本一模一樣', () => {
    const rebuilt = buildItem(recipe, 'magician')
    expect(rebuilt.item_total_option).toEqual(GLOVE.item_total_option)
    expect(rebuilt.starforce).toBe('17')
    expect(rebuilt.potential_option_grade).toBe('傳說')
    expect(rebuilt.additional_potential_option_3).toBeNull()
  })

  it('只改潛能，星力與星火那兩層原封不動 —— 不能因為重算而悄悄變了', () => {
    const edited = { ...recipe, potential: { rank: 'legendary' as const, lines: ['INT +13%'] } }
    const rebuilt = buildItem(edited, 'magician')
    expect(rebuilt.item_starforce_option).toEqual(GLOVE.item_starforce_option)
    expect(rebuilt.item_add_option).toEqual(GLOVE.item_add_option)
    expect(rebuilt.potential_option_2).toBeNull()
  })

  it('星數動了才改用公式重算', () => {
    const more = withStars(recipe, 22)
    expect(more.star).toEqual({ count: 22, fixed: null })
    const rebuilt = buildItem(more, 'magician')
    expect(rebuilt.starforce).toBe('22')
    expect(Number(rebuilt.item_starforce_option.int)).toBeGreaterThan(70)
  })

  it('星數沒變就不動', () => {
    expect(withStars(recipe, 17)).toBe(recipe)
  })

  it('星數不會超過這個等級的上限（Lv200 是 30 星）', () => {
    expect(withStars(recipe, 99).star.count).toBe(30)
  })
})

describe('星火', () => {
  it('同步來的沿用總數；改成自己挑之後用階級算', () => {
    const recipe = recipeFromItem(GLOVE)
    expect(flameOption(recipe)).toEqual({ str: 22, dex: 6, int: 6, attackPower: 1, allStat: 3 })

    const picked = {
      ...recipe,
      flame: {
        ...recipe.flame,
        manual: null,
        lines: [{ type: 'int' as const, grade: 7 as const }],
      },
    }
    // Lv200 單屬性係數 11 × 7 階
    expect(flameOption(picked)).toEqual({ int: 77 })
  })
})

describe('每一層能不能改，由這件裝備決定', () => {
  const rules = (
    name: string,
    part: string,
    level: number,
    total = 8,
    over: Partial<Pick<Recipe, 'potential' | 'additional' | 'specialRing' | 'star'>> = {},
  ) =>
    layerRules({
      name,
      part,
      level,
      scroll: { used: 0, total, stats: {} },
      star: { count: 0, fixed: null },
      potential: { rank: null, lines: [] },
      additional: { rank: null, lines: [] },
      ...over,
    })

  it('一般裝備五層都能改', () => {
    const r = rules('神祕冥界幽靈魔導士手套', '手套', 200)
    expect([r.scroll, r.star, r.flame, r.potential, r.additional]).toEqual([
      'edit',
      'edit',
      'edit',
      'edit',
      'edit',
    ])
  })

  it('創世與命運武器：卷軸與星力鎖住，星火與潛能照樣能洗', () => {
    for (const name of ['創世長杖', '命運長杖']) {
      const r = rules(name, '長杖', 200)
      expect(r.scroll).toBe('locked')
      expect(r.star).toBe('locked')
      expect(r.flame).toBe('edit')
      expect(r.potential).toBe('edit')
      expect(r.note).not.toBe('')
    }
  })

  it('徽章有潛能但不能衝星 —— 不能拿「有沒有潛能」來推能不能衝星', () => {
    const r = rules('創世徽章', '徽章', 200, 0)
    expect(r.star).toBe('none')
    expect(r.scroll).toBe('none')
  })

  it('稱號與圖騰零層：是道具、可以換，但沒有任何打造要素', () => {
    for (const part of ['稱號', '圖騰']) {
      const r = rules('隨便', part, 0, 0)
      expect([r.scroll, r.star, r.flame, r.potential, r.additional]).toEqual([
        'none',
        'none',
        'none',
        'none',
        'none',
      ])
    }
  })
  it('身上已經有潛能就一定洗得動，不看統計', () => {
    const special = rules('沒收錄的胸章', '胸章', 100, 0, {
      potential: { rank: 'legendary', lines: ['INT +13%'] },
    })
    expect(special.potential).toBe('edit')
  })

  it('統計說不出話的底不亂擋（寧可多給一個選項，也不要擋掉真的做得出來的裝備）', () => {
    const unknown = rules('資料庫裡沒有的胸章', '胸章', 100, 0)
    expect(unknown.potential).toBe('edit')
  })

  it('徽章跟胸章是兩回事，徽章照樣能洗', () => {
    const r = rules('米特拉的憤怒：法師', '徽章', 200, 0)
    expect(r.potential).toBe('edit')
  })

  it('衝不了星的基底：星力那層關掉（覺醒戒指 278 件觀察全是 0★）', () => {
    expect(rules('覺醒戒指', '戒指', 120, 0).star).toBe('none')
    expect(rules('永恆火焰戒指', '戒指', 120, 0).star).toBe('none')
    // 同部位衝得了星的照樣開著
    expect(rules('頂級培羅德戒指', '戒指', 150, 7).star).toBe('edit')
  })

  it('身上已經有星就一定衝得動，不看統計', () => {
    const starred = rules('覺醒戒指', '戒指', 120, 0, { star: { count: 5, fixed: null } })
    expect(starred.star).toBe('edit')
  })

  it('特殊戒指五層全鎖（打王掉的）', () => {
    const r = rules('永續戒指', '戒指', 110, 0, { specialRing: 4 })
    expect([r.scroll, r.star, r.flame, r.potential, r.additional]).toEqual([
      'none',
      'none',
      'none',
      'none',
      'none',
    ])
  })
})

describe('從基底庫挑一件', () => {
  const base: ItemBase = {
    name: '神祕冥界幽靈魔導士手套',
    part: '手套',
    level: 200,
    base: { int: '40', luk: '40', magic_power: '9', armor: '250' },
    scrollSlots: 8,
    icon: 'x',
  }

  it('各層全空，總數值就是基底', () => {
    const recipe = recipeFromBase(base)
    expect(recipe.scroll).toEqual({ used: 0, total: 8, stats: {} })
    expect(recipe.star.count).toBe(0)
    const item = buildItem(recipe, 'magician')
    expect(item.item_total_option).toEqual({ int: '40', luk: '40', magic_power: '9', armor: '250' })
    expect(item.scroll_upgradeable_count).toBe('8')
    expect(item.potential_option_grade).toBeNull()
  })

  it('創世武器一做出來就是 22 星 —— 遊戲裡不存在其他星數的', () => {
    const staff = recipeFromBase({
      ...base,
      name: '創世長杖',
      part: '長杖',
      base: { magic_power: '406' },
    })
    expect(staff.star.count).toBe(22)
    expect(buildItem(staff, 'magician').starforce).toBe('22')
  })

  it('成品的欄位名稱跟著部位走：戒指預設放戒指1，長杖放武器', () => {
    expect(defaultSlot('戒指')).toBe('戒指1')
    expect(defaultSlot('長杖')).toBe('武器')
    expect(defaultSlot('盾牌')).toBe('輔助武器')
  })
})

describe('材料區：推薦詞條', () => {
  const SLOTS = { main: 'int', sub: 'luk', attack: 'magicPower' } as const
  const glove = { name: '神祕冥界幽靈魔導士手套', part: '手套', level: 200 }

  it('手套傳說：兩排就是玩家在洗的那幾條，固定值不進推薦', async () => {
    const { linePool } = await import('@/app/core/materials')
    const pool = linePool(glove, 'legendary', 'main', SLOTS)
    expect(pool.rows.map((row) => row.rank)).toEqual(['legendary', 'unique'])
    expect(pool.rows[0].useful).toEqual(
      expect.arrayContaining(['INT +13%', '全屬性 +10%', 'LUK +13%', '爆擊傷害 +8%']),
    )
    expect(pool.rows[1].useful).toEqual(
      expect.arrayContaining(['INT +10%', '全屬性 +7%', 'LUK +10%']),
    )
    for (const row of pool.rows) {
      for (const text of row.useful) expect(text.endsWith('%')).toBe(true)
    }
  })

  it('手套洗不出魔攻%、BOSS、無視 —— 要列成「洗不出」，不是直接消失', async () => {
    const { linePool } = await import('@/app/core/materials')
    const pool = linePool(glove, 'legendary', 'main', SLOTS)
    expect(pool.unavailable).toEqual(
      expect.arrayContaining(['魔法攻擊力 %', 'BOSS 傷害', '無視防禦']),
    )
    expect(pool.unavailable).not.toContain('爆擊傷害')
  })

  it('沒設定階級就沒有詞條可挑', async () => {
    const { linePool } = await import('@/app/core/materials')
    expect(linePool(glove, null, 'main', SLOTS).rows).toEqual([])
  })
})
