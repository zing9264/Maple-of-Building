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
import { hasPotential, type PotentialRank } from '@/building/data/potentials'
import type { EquipmentItem, ItemOption } from '@/building/services/nexonApi'
import { EQUIP_SLOTS, fitsSlot } from './slots'

export interface PotentialPick {
  rank: PotentialRank | null
  /** 最多三條，已套好數值的顯示字串（「INT +13%」） */
  lines: string[]
}

export interface Recipe {
  name: string
  part: string
  level: number
  icon?: string
  /** 白：基底。稱號、圖騰這類沒有打造層的道具，數值全在這裡 */
  base: NumericOption
  /**
   * 紫：卷軸。v1 不碰卷軸資料庫 —— 種類太雜、很多卷本來就沒有可估的期望值，
   * 所以只記兩件事：用掉幾格、這層總共加了什麼。
   */
  scroll: { used: number; total: number; stats: NumericOption }
  /** 黃：星力。fixed 有值＝星數沒動過，沿用遊戲算的那份 */
  star: { count: number; fixed: NumericOption | null }
  /** 藍綠：星火。manual 有值＝沿用同步來的總數；玩家改成自己挑之後就是 lines */
  flame: { lines: FlameLine[]; manual: NumericOption | null; bossReward: boolean }
  potential: PotentialPick
  additional: PotentialPick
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
export function layerRules(recipe: Pick<Recipe, 'name' | 'part' | 'level' | 'scroll'>): LayerRules {
  const subcategory = subcategoryOf(recipe.part, recipe.name)
  const potential: LayerMode = subcategory && hasPotential(subcategory, 'main') ? 'edit' : 'none'
  const additional: LayerMode =
    subcategory && hasPotential(subcategory, 'additional') ? 'edit' : 'none'
  const flame: LayerMode = canFlame(recipe.part) ? 'edit' : 'none'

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

  // 潛能、星火、星力都沒有的，就是稱號／圖騰那一類：是道具、可以換，但沒有打造層
  const canStar = !NO_STARFORCE_PARTS.has(recipe.part) && maxStarFor(recipe.level) > 0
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
    base: layered ? base : normalizeLayer(item.item_total_option),
    scroll: { used, total: used + (Number(item.scroll_upgradeable_count) || 0), stats: etc },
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
