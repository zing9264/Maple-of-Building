// 製作台的核心：配方 ⇄ 道具。純函式。
//
// 物品欄裡的道具一律是 API 的形狀（EquipmentItem），那是「成品」。製作台編輯的是**配方**
// —— 基底是哪一件、卷軸加了什麼、幾顆星、星火哪幾條、潛能哪三條 —— 改完再重新生成成品。
//
// 兩個方向都要有：
//   配方 → 成品   buildItem()。各層分開算、加總成 item_total_option，跟同步來的道具一模一樣，
//                 所以戰鬥力模型不用知道這件是自製的。
//   成品 → 配方   recipeFromItem()。「複製我身上的，改幾項」就靠這個 —— 把同步來的那件拆回各層。
//
// 拆回來的配方有一個重點：**沒動過的層要原封不動**。同步來的星力數值是遊戲算的，我們的
// 公式再準也可能差一點；玩家只想改潛能，星力那層就不該因為重算而悄悄變了。所以每一層都
// 留著原始數值，只有玩家真的動了那一層才改用重算的。

import {
  computeStarforce,
  gearKindOf,
  inferItemJob,
  maxStarFor,
  partGainsMaxHp,
  type JobCategory,
  type NumericOption,
} from '@/building/core/starforce'
import { sumFlames, type FlameLine } from '@/building/core/flame'
import { normalizeLayer } from '@/building/core/gearAdapters'
import { weaponSetFromName } from '@/building/core/weaponDerive'
import { isWeaponPart } from '@/building/data/equipSlots'
import { canFlame } from '@/building/data/flameParts'
import { subcategoryOf } from '@/building/data/partSubcategory'
import { hasPotential, type PotentialRank, type PotentialSlot } from '@/building/data/potentials'
import { canTakePotential, canTakeStar } from './bases'
import { HAMMER_MAX } from './hammer'
import type { EquipmentItem, ItemOption } from '@/building/services/nexonApi'
import { EQUIP_SLOTS, fitsSlot } from './slots'

export interface PotentialPick {
  rank: PotentialRank | null
  /** 最多三條，已套好數值的顯示字串（「INT +13%」） */
  lines: string[]
}

/** 製作台上用掉的一張卷軸。roll＝實際骰到的攻擊力（有隨機值的才有） */
export interface ScrollPick {
  id: string
  roll?: number
}

export interface Recipe {
  name: string
  part: string
  level: number
  icon?: string
  /** 白：基底。稱號、圖騰這類沒有打造層的道具，數值全在這裡 */
  base: NumericOption
  /**
   * 紫：卷軸。stats 永遠是這層的總數（算戰鬥力只看它）。
   * picks 是從卷軸資料庫挑的那幾張 —— 挑一張就把它的效果加進 stats、拿掉就減回去，
   * 所以玩家照樣可以直接改總數（同步來的裝備只有總數，拆不回是哪幾張）。
   * picks 只拿來算花了多少錢。
   */
  scroll: {
    used: number
    total: number
    stats: NumericOption
    picks?: ScrollPick[]
    /** 白金鎚子多開了幾格（0～5）。**已經算在 total 裡**，這裡只是記著給成本用 */
    hammer?: number
  }
  /** 黃：星力。fixed 有值＝星數沒動過，沿用遊戲算的那份 */
  star: { count: number; fixed: NumericOption | null }
  /** 藍綠：星火。manual 有值＝沿用同步來的總數；玩家改成自己挑之後就是 lines */
  flame: { lines: FlameLine[]; manual: NumericOption | null; bossReward: boolean }
  potential: PotentialPick
  additional: PotentialPick
  /**
   * 特殊戒指（規範、永續…）的技能等級。這種戒指是打王隨機掉的，
   * 沒有潛能、沒有卷軸格、不能衝星 —— 想要更好的只能再去打王，不在配裝的範圍內。
   */
  specialRing?: number
  /** 這件的方塊帳（「使用方塊」裡實際點掉的）—— 親手模擬的那個價 */
  cubes?: CubeLedger
}

export interface CubeLedger {
  /** 方塊 id → 用掉幾顆 */
  spent: Record<string, number>
  /** 神祕的氣息用掉多少 */
  essence: number
  /** 開始洗之前估的（期望值），留著跟實際比 */
  estimate?: { cube: string; mean: number; median: number; p90: number; target: string[][] }
}

export type LayerMode = 'edit' | 'locked' | 'none'

export interface LayerRules {
  scroll: LayerMode
  star: LayerMode
  flame: LayerMode
  potential: LayerMode
  additional: LayerMode
  /** 鎖住的理由，給畫面顯示 */
  note: string
}

const RANK_TEXT: Record<PotentialRank, string> = {
  legendary: '傳說',
  unique: '罕見',
  epic: '稀有',
  rare: '特殊',
}
const RANK_BY_TEXT = Object.fromEntries(
  Object.entries(RANK_TEXT).map(([key, text]) => [text, key]),
) as Record<string, PotentialRank>

/**
 * 不能衝星的部位。星力介面在遊戲裡根本放不進這些東西。
 * 徽章有潛能卻不能衝星，所以不能拿「有沒有潛能」來推。
 */
const NO_STARFORCE_PARTS: ReadonlySet<string> = new Set([
  '勳章',
  '徽章',
  '胸章',
  '口袋道具',
  '輔助特殊技能戒指',
  '機器人',
  '拼圖',
  '稱號',
  '圖騰',
  '寶石',
])

/** 創世與命運武器：出廠就是 22 星、卷軸用完，這兩層永久鎖住；星火與潛能照樣能洗 */
const FIXED_STAR_SETS = new Set(['genesis', 'fortune'])
const FIXED_STARS = 22

/**
 * 每一層能不能改，由**這件裝備**決定，不是全域設定。
 *
 * 一般裝備五層、創世命運三層、稱號圖騰零層 —— 同一個製作台、同一條規則。
 */
/** 活動裝（玩家標記「不可改造」）：可以換上換下、跟別的比，但每一層都鎖住 */
export function eventRules(rules: LayerRules): LayerRules {
  const lock = (mode: LayerMode): LayerMode => (mode === 'none' ? 'none' : 'locked')
  return {
    scroll: lock(rules.scroll),
    star: lock(rules.star),
    flame: lock(rules.flame),
    potential: lock(rules.potential),
    additional: lock(rules.additional),
    note: '活動裝：數值固定，不能改造。可以換上換下、跟別的比；要取消標記，在物品欄對它按右鍵。',
  }
}

// ── 轉換：創世 → 命運、副手 → 阿斯特拉。都是「產生一件新道具」，不是一個畫面 ──

/**
 * 命運武器超越：星力固定 22、卷軸鎖住（繼承）、星火繼承、潛能繼承並上調、靈魂繼承（角色層級，不用管）。
 * 上調規則照遊戲內比較畫面：潛能的 BOSS +5%；附加的 BOSS +2%、無視防禦 +2%。
 * 其他詞遊戲畫面沒列，照原樣繼承（台版的攻擊力% 已經是 +1% 版，不再變）。
 */
export function toFortune(source: Recipe, fortuneBase: Recipe): Recipe {
  const bump = (text: string, re: RegExp, add: number) =>
    text.replace(re, (_, pre: string, n: string) => `${pre}${Number(n) + add}%`)
  const next = JSON.parse(JSON.stringify(source)) as Recipe
  next.name = fortuneBase.name
  next.level = fortuneBase.level
  next.icon = fortuneBase.icon ?? next.icon
  next.base = fortuneBase.base
  next.star = { count: FIXED_STARS, fixed: null }
  next.potential.lines = next.potential.lines.map((t) =>
    bump(t, /^(攻擊BOSS怪物時傷害增加 \+)(\d+)%$/, 5),
  )
  next.additional.lines = next.additional.lines.map((t) =>
    bump(bump(t, /^(攻擊BOSS怪物時傷害增加 \+)(\d+)%$/, 2), /^(無視怪物防禦力 \+)(\d+)%$/, 2),
  )
  delete next.cubes
  return next
}

/** 打造成阿斯特拉：潛能與附加繼承，其餘層清空（阿斯特拉的卷軸、星力、星火不能強化） */
export function toAstra(source: Recipe): Recipe {
  const next = JSON.parse(JSON.stringify(source)) as Recipe
  next.name = `阿斯特拉${source.part}`
  next.scroll = { used: 0, total: 0, stats: {} }
  next.star = { count: 0, fixed: null }
  next.flame = { lines: [], manual: null, bossReward: false }
  delete next.cubes
  return next
}

export function layerRules(
  recipe: Pick<
    Recipe,
    'name' | 'part' | 'level' | 'scroll' | 'star' | 'specialRing' | 'potential' | 'additional'
  >,
): LayerRules {
  // 特殊戒指（規範、永續…）：打王隨機掉的，沒有潛能、沒有卷軸格、不能衝星。
  // 認的是 API 的 special_ring_level，不是名字 —— 之後出新的特殊戒指也不用改程式。
  if (recipe.specialRing) {
    return {
      scroll: 'none',
      star: 'none',
      flame: 'none',
      potential: 'none',
      additional: 'none',
      note: '特殊戒指是打王隨機掉的，沒有任何打造層 —— 想要更好的只能再去打王。',
    }
  }
  const subcategory = subcategoryOf(recipe.part, recipe.name)
  /**
   * 潛能分兩關：部位有沒有（官方潛能表）、**這個基底**有沒有（爬蟲的觀察統計）。
   *
   * 第二關是必要的：胸章只有 7% 的基底上得了潛能、寶石只有 6%，光看部位會叫玩家
   * 去洗一件洗不了的裝備。統計說「樣本夠而且一件都沒有」才擋；樣本不足就不下結論。
   * 這件身上現在就有潛能的話，什麼統計都不用看 —— 它顯然上得了。
   */
  const allowed = (slot: PotentialSlot, now: PotentialRank | null): LayerMode => {
    if (!subcategory || !hasPotential(subcategory, slot)) return 'none'
    if (now) return 'edit'
    return canTakePotential(recipe.name, slot) === 'no' ? 'none' : 'edit'
  }
  const potential = allowed('main', recipe.potential.rank)
  const additional = allowed('additional', recipe.additional.rank)
  const flame: LayerMode = canFlame(recipe.part) ? 'edit' : 'none'

  // 阿斯特拉副手：價值全在潛能；卷軸、星力、星火都不能強化
  if (recipe.name.startsWith('阿斯特拉')) {
    return {
      scroll: recipe.scroll.total > 0 ? 'locked' : 'none',
      star: 'none',
      flame: 'none',
      potential,
      additional,
      note: '阿斯特拉副手的卷軸、星力、星火都不能強化；潛能與附加照樣能洗。',
    }
  }

  if (isWeaponPart(recipe.part) && FIXED_STAR_SETS.has(weaponSetFromName(recipe.name))) {
    return {
      scroll: 'locked',
      star: 'locked',
      flame,
      potential,
      additional,
      note: '創世與命運武器出廠就是 22 星、卷軸用完，這兩層不能動；星火與潛能照樣能洗。',
    }
  }

  // 潛能、星火、星力都沒有的，就是稱號／圖騰那一類：是道具、可以換，但沒有打造層。
  // 部位擋掉一批之後還有漏網的：覺醒戒指、永恆火焰戒指、GLORY小隊戒指這些「戒指」
  // 衝不了星，但部位是可以衝的 —— 那一層靠觀察統計擋。
  // 一樣有保險：這件身上**現在就有星**的話直接放行，不看統計。
  const canStar =
    !NO_STARFORCE_PARTS.has(recipe.part) &&
    maxStarFor(recipe.level) > 0 &&
    (recipe.star.count > 0 || canTakeStar(recipe.name) !== 'no')
  return {
    scroll: recipe.scroll.total > 0 ? 'edit' : 'none',
    star: canStar ? 'edit' : 'none',
    flame,
    potential,
    additional,
    note: '',
  }
}

// ── 數值層：駝峰（計算用）⇄ 蛇形字串（API 的形狀）──

const TO_SNAKE: Record<
  keyof NumericOption,
  keyof ItemOption | 'max_hp' | 'max_mp' | 'speed' | 'jump'
> = {
  str: 'str',
  dex: 'dex',
  int: 'int',
  luk: 'luk',
  attackPower: 'attack_power',
  magicPower: 'magic_power',
  armor: 'armor',
  maxHp: 'max_hp',
  maxMp: 'max_mp',
  speed: 'speed',
  jump: 'jump',
  bossDamage: 'boss_damage',
  ignoreDefense: 'ignore_monster_armor',
  allStat: 'all_stat',
  damage: 'damage',
}

export function toItemOption(option: NumericOption): ItemOption {
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(option)) {
    const snake = TO_SNAKE[key as keyof NumericOption]
    if (snake && value) result[snake] = String(value)
  }
  return result as ItemOption
}

export function addOptions(...layers: NumericOption[]): NumericOption {
  const total: NumericOption = {}
  for (const layer of layers) {
    for (const [key, value] of Object.entries(layer)) {
      const k = key as keyof NumericOption
      total[k] = (total[k] ?? 0) + Number(value ?? 0)
    }
  }
  return total
}

// ── 各層實際的數值 ──

export function starOption(recipe: Recipe, job: JobCategory): NumericOption {
  if (recipe.star.fixed) return recipe.star.fixed
  return computeStarforce({
    reqLevel: recipe.level,
    star: recipe.star.count,
    kind: gearKindOf(recipe.part, isWeaponPart(recipe.part)),
    job: inferItemJob(recipe.part, job),
    base: recipe.base,
    upgrade: recipe.scroll.stats,
    gainsMaxHp: partGainsMaxHp(recipe.part),
  })
}

export function flameOption(recipe: Recipe): NumericOption {
  if (recipe.flame.manual) return recipe.flame.manual
  return sumFlames(recipe.flame.lines, {
    reqLevel: recipe.level,
    isWeapon: isWeaponPart(recipe.part),
    bossReward: recipe.flame.bossReward,
    baseAttackPower: recipe.base.attackPower ?? 0,
    baseMagicPower: recipe.base.magicPower ?? 0,
  })
}

/** 這件道具預設放哪一格（戒指 → 戒指1） */
export function defaultSlot(part: string): string {
  const probe = { item_equipment_part: part } as EquipmentItem
  return EQUIP_SLOTS.find((slot) => fitsSlot(probe, slot)) ?? part
}

// ── 配方 → 成品 ──

export function buildItem(
  recipe: Recipe,
  job: JobCategory,
  slot = defaultSlot(recipe.part),
): EquipmentItem {
  const star = starOption(recipe, job)
  const flame = flameOption(recipe)
  const total = addOptions(recipe.base, recipe.scroll.stats, star, flame)
  const line = (pick: PotentialPick, index: number): string | null => pick.lines[index] || null

  return {
    item_equipment_part: recipe.part,
    item_equipment_slot: slot,
    item_name: recipe.name,
    item_icon: recipe.icon,
    item_base_option: {
      ...toItemOption(recipe.base),
      base_equipment_level: recipe.level,
    } as ItemOption,
    item_etc_option: toItemOption(recipe.scroll.stats),
    item_starforce_option: toItemOption(star),
    item_add_option: toItemOption(flame),
    item_total_option: toItemOption(total),
    starforce: String(recipe.star.count),
    scroll_upgrade: String(recipe.scroll.used),
    scroll_upgradeable_count: String(Math.max(0, recipe.scroll.total - recipe.scroll.used)),
    cuttable_count: '0',
    // 遊戲的寫法：鎚子加開幾格，這一欄就是負幾（實測敲過 3 次是 -3）
    scroll_resilience_count: String(-(recipe.scroll.hammer ?? 0)),
    golden_hammer_flag: '',
    potential_option_grade: recipe.potential.rank ? RANK_TEXT[recipe.potential.rank] : null,
    potential_option_1: line(recipe.potential, 0),
    potential_option_2: line(recipe.potential, 1),
    potential_option_3: line(recipe.potential, 2),
    additional_potential_option_grade: recipe.additional.rank
      ? RANK_TEXT[recipe.additional.rank]
      : null,
    additional_potential_option_1: line(recipe.additional, 0),
    additional_potential_option_2: line(recipe.additional, 1),
    additional_potential_option_3: line(recipe.additional, 2),
    soul_name: null,
    soul_option: null,
  }
}

// ── 成品 → 配方 ──

const picks = (grade: string | null, lines: Array<string | null>): PotentialPick => ({
  rank: RANK_BY_TEXT[String(grade ?? '').trim()] ?? null,
  lines: lines.filter((text): text is string => Boolean(text)),
})

export function recipeFromItem(item: EquipmentItem): Recipe {
  const baseRaw = item.item_base_option as ItemOption & { base_equipment_level?: number }
  const base = normalizeLayer(item.item_base_option)
  const star = normalizeLayer(item.item_starforce_option)
  const etc = normalizeLayer(item.item_etc_option)
  const add = normalizeLayer(item.item_add_option)
  // 寶石這類四層全空的，數值只存在總數裡
  const layered = [base, star, etc, add].some((layer) => Object.keys(layer).length > 0)
  const used = Number(item.scroll_upgrade) || 0

  return {
    name: item.item_name,
    part: item.item_equipment_part,
    level: Number(baseRaw?.base_equipment_level) || 0,
    icon: item.item_icon,
    specialRing: Number(item.special_ring_level) || undefined,
    base: layered ? base : normalizeLayer(item.item_total_option),
    scroll: {
      used,
      total: used + (Number(item.scroll_upgradeable_count) || 0),
      stats: etc,
      // 負數＝白金鎚子加開的格數（見 nexonApi 的說明）；正數是別的意思，不算
      hammer:
        Math.min(HAMMER_MAX, Math.max(0, -(Number(item.scroll_resilience_count) || 0))) ||
        undefined,
    },
    star: { count: Number(item.starforce) || 0, fixed: star },
    flame: {
      lines: [],
      manual: add,
      bossReward: weaponSetFromName(item.item_name) !== '',
    },
    potential: picks(item.potential_option_grade, [
      item.potential_option_1,
      item.potential_option_2,
      item.potential_option_3,
    ]),
    additional: picks(item.additional_potential_option_grade, [
      item.additional_potential_option_1,
      item.additional_potential_option_2,
      item.additional_potential_option_3,
    ]),
  }
}

// ── 基底 → 配方 ──

export interface ItemBase {
  name: string
  part: string
  level: number
  base: ItemOption
  scrollSlots: number
  icon?: string
  /** 爬蟲觀察到幾件 */
  seen?: number
  /** 其中幾件身上帶著主潛能／附加潛能 —— 「這個底上不上得了潛能」就是靠這兩個數字 */
  seenPot?: number
  seenAdd?: number
  /** 其中幾件衝過星（星數 > 0）—— 「這個底衝不衝得了星」靠這個 */
  seenStar?: number
}

/** 從基底庫挑一件：各層全空，從零開始做 */
export function recipeFromBase(base: ItemBase): Recipe {
  const fixedStar = isWeaponPart(base.part) && FIXED_STAR_SETS.has(weaponSetFromName(base.name))
  return {
    name: base.name,
    part: base.part,
    level: base.level,
    icon: base.icon,
    base: normalizeLayer(base.base),
    scroll: { used: 0, total: base.scrollSlots ?? 0, stats: {} },
    star: { count: fixedStar ? FIXED_STARS : 0, fixed: null },
    flame: { lines: [], manual: null, bossReward: weaponSetFromName(base.name) !== '' },
    potential: { rank: null, lines: [] },
    additional: { rank: null, lines: [] },
  }
}

/** 星數動過了：丟掉遊戲算的那份，之後用公式重算 */
export function withStars(recipe: Recipe, count: number): Recipe {
  const capped = Math.max(0, Math.min(count, maxStarFor(recipe.level)))
  if (capped === recipe.star.count) return recipe
  return { ...recipe, star: { count: capped, fixed: null } }
}
