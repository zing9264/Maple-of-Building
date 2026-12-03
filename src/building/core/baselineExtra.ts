// 戰鬥力基準的其餘來源：聯盟三項、HEXA、內在潛能、稱號，以及玩家手填的技能與師徒。
//
// 這些原本都沒接上，所以自動推導出來的［套用中的數值］對不上遊戲（實測主教 Lv284：
// INT 基本數值 5358 對 5916、％未套用 26700 對 29280），玩家只好把三個總數整組抄進來
// 覆寫。問題是**那三個總數跟裝備有關，換一件就過期**，而 app 不會說 —— 實際發生過
// （存檔裡抄的 5904，遊戲已經是 5916）。
//
// 接上之後的分工：跟裝備有關的全部自動推導，只有跟裝備無關的（技能、師徒）才手填。
//
// 每一條的分類（基本數值／％／％未套用）都對過遊戲屬性視窗的提示框：
//
//   ［基本數值］   聯盟戰地攻擊隊 25（佔領）、聯盟神器 75、冠軍徽章 20、VIP銀牌 6（稱號）
//   ［％未套用］   聯盟戰地攻擊隊 680（隊員）、HEXA能力值 1900
//   魔法攻擊力［基本數值］  聯盟戰地攻擊隊 15、聯盟神器 30、冠軍徽章 10、VIP銀牌 4、師徒系統 5
//   BOSS／爆傷／傷害        HEXA、聯盟戰地攻擊隊、聯盟神器、能力 都是直接相加的百分比
//
// 注意「聯盟戰地攻擊隊」同一個名字在提示框裡出現兩次、進不同的桶：
// 佔領格（union_occupied_stat）進基本數值，隊員效果（union_raider_stat）進％未套用。

import type { CashItem, HexaStatCore, PetInfo, TitleInfo } from '../services/nexonApi'
import { addTo, emptySource, type BaselineSource, type ManualInput } from './baseline'
import type { StatKey } from './optionParser'
import type { StatSlots } from './powerDelta'

const FOUR_STATS: readonly StatKey[] = ['str', 'dex', 'int', 'luk']
const STAT_BY_LABEL: Record<string, StatKey> = { STR: 'str', DEX: 'dex', INT: 'int', LUK: 'luk' }

type Bucket = Partial<Record<StatKey, number>>

interface LineTarget {
  /** 四項主屬性（含全屬性）要進哪個桶 */
  stat: Bucket
  /** 攻擊力／魔力 */
  attack: Bucket
  /** 傷害、BOSS 傷害、爆擊傷害 */
  percent: Bucket
}

/**
 * 與戰鬥力無關、或是條件觸發而無法靜態換算的敘述。
 * 已知且刻意略過 —— 不算「看不懂」，否則每次同步都是一長串雜訊。
 *
 * 「技能」：只對特定技能生效的加成（聯盟神器「終極攻擊類技能的傷害增加3%」），
 * 遊戲的傷害提示框不列它，戰鬥力也不吃。
 * 「經驗」：「10%追加經驗」這種沒寫「值」的寫法（稱號 金色光芒冒險者）。
 * 「星力」：稱號給的星力（金色光芒冒險者「星力+ 30」）是星力地圖用的，不是裝備的星數，
 * 不進戰鬥力。遊戲的屬性提示框列了那個稱號的全屬、攻魔、BOSS，沒有任何一行跟它有關。
 */
const IRRELEVANT =
  /機率|經驗|楓幣|掉落|耐性|有效時間|持續時間|移動速度|冷卻|最大\s*HP|最大\s*MP|無視|狀態異常|對象數量|技能|星力/

const numberIn = (text: string): number => {
  const match = /(\d+(?:\.\d+)?)/.exec(text)
  return match ? Number(match[1]) : 0
}

/**
 * 解析聯盟／徽章／稱號那一類「一行一個效果」的自由文字。
 *
 * 語序不固定（「增加INT 80」「全屬性增加75」「攻擊力/魔力增加 10」「全屬性 +6」），
 * 所以只認關鍵字與數字，不去理解句子。回傳 false 代表這行看起來該算卻讀不懂。
 */
function absorbLine(line: string, target: LineTarget): boolean {
  const text = String(line ?? '')
    .trim()
    // 括號裡是補充說明（「(主動混合型、5轉、6轉技能不會套用。)」），裡面的頓號不是子句分隔
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/。$/, '')
  if (!text) return true

  // 「增加STR、DEX、LUK 40」：頓號分隔的是屬性清單，不是多個子句，要先處理
  const multi = /^增加\s*((?:STR|DEX|INT|LUK)(?:、(?:STR|DEX|INT|LUK))+)\s*(\d+)$/.exec(text)
  if (multi) {
    for (const label of multi[1].split('、'))
      addTo(target.stat, STAT_BY_LABEL[label], Number(multi[2]))
    return true
  }

  let understood = true
  for (const clause of text.split('、')) {
    if (!absorbClause(clause.trim(), target)) understood = false
  }
  return understood
}

function absorbClause(clause: string, target: LineTarget): boolean {
  if (!clause) return true
  const value = numberIn(clause)

  // BOSS 要排在「傷害」前面判斷，爆擊傷害同理 —— 三者都含「傷害」兩個字
  if (/boss/i.test(clause) && clause.includes('傷害')) {
    // 「攻擊陷入狀態異常的對象時，傷害增加」這類條件句不會有 BOSS 字樣，不會誤判到這裡
    addTo(target.percent, 'bossDamage', value)
    return value > 0
  }
  if (IRRELEVANT.test(clause)) return true
  if (clause.includes('爆擊傷害')) {
    addTo(target.percent, 'critDamage', value)
    return value > 0
  }
  if (/^(?:增加)?傷害/.test(clause) || /^傷害增加/.test(clause)) {
    addTo(target.percent, 'damage', value)
    return value > 0
  }
  if (clause.includes('全屬性')) {
    for (const key of FOUR_STATS) addTo(target.stat, key, value)
    return value > 0
  }

  const single = /(STR|DEX|INT|LUK)/.exec(clause)
  if (single) {
    addTo(target.stat, STAT_BY_LABEL[single[1]], value)
    return value > 0
  }

  // 「魔法攻擊力」裡也有「攻擊力」三個字，要排除掉才不會把魔攻算進物攻
  const hasMagic = /魔法攻擊力|魔力/.test(clause)
  const hasAttack = /(?<!魔法)攻擊力/.test(clause)
  if (hasMagic || hasAttack) {
    if (hasAttack) addTo(target.attack, 'attackPower', value)
    if (hasMagic) addTo(target.attack, 'magicPower', value)
    return value > 0
  }

  return false
}

function absorbLines(lines: readonly string[], source: BaselineSource, target: LineTarget): void {
  for (const line of lines ?? []) {
    if (!absorbLine(line, target)) source.unrecognized.push(`${source.label}：${line}`)
  }
}

// ── 聯盟戰地攻擊隊 ─────────────────────────────────

/**
 * 佔領格的主屬性進基本數值（吃 ％），隊員效果的主屬性進％未套用（不吃 ％）。
 * 實測 INT：佔領 25 列在［基本數值］，隊員 100+80×6+100 = 680 列在［％未套用數值］。
 */
export function unionRaiderBaseline(
  raiderStat: readonly string[],
  occupiedStat: readonly string[],
): BaselineSource {
  const source = emptySource('聯盟戰地攻擊隊')
  absorbLines(occupiedStat, source, {
    stat: source.flat,
    attack: source.flat,
    percent: source.percent,
  })
  absorbLines(raiderStat, source, {
    stat: source.noApply,
    attack: source.flat,
    percent: source.percent,
  })
  return source
}

/** 聯盟神器：全屬性與攻擊力都列在［基本數值］ */
export function unionArtifactBaseline(effects: readonly string[]): BaselineSource {
  const source = emptySource('聯盟神器')
  absorbLines(effects, source, {
    stat: source.flat,
    attack: source.flat,
    percent: source.percent,
  })
  return source
}

/** 冠軍徽章：同樣列在［基本數值］ */
export function championBaseline(badgeStats: readonly string[]): BaselineSource {
  const source = emptySource('冠軍徽章')
  absorbLines(badgeStats, source, {
    stat: source.flat,
    attack: source.flat,
    percent: source.percent,
  })
  return source
}

// ── 內在潛能 ───────────────────────────────────────

/**
 * 遊戲提示框裡叫「能力」。實測只驗證過 BOSS 傷害（傳說 18%）。
 * 主屬性與攻擊力類的能力沒有實測資料，先比照聯盟神器放基本數值 ——
 * 放錯的話逐屬性對帳會翻黃，不會安靜地錯。
 */
export function abilityBaseline(lines: readonly string[]): BaselineSource {
  const source = emptySource('能力')
  absorbLines(lines, source, {
    stat: source.flat,
    attack: source.flat,
    percent: source.percent,
  })
  return source
}

// ── 時裝 ──────────────────────────────────────────

/**
 * 時裝帶的能力值。API 給的是結構化的 {option_type, option_value}，都是固定值。
 * 能力值有期限的，過期就不算。
 */
/**
 * 月光迷你系列寵物的效果（提示框：「攻擊Boss時，提升傷害5%。兩個重疊效果：+7%。三個重疊效果：+8%」）。
 *
 * 這是**套裝式**的：同一種效果的寵物帶幾隻，就疊到第幾階 —— 一隻 5%、兩隻 5+7、三隻 5+7+8。
 * 不是每隻各算各的：蓮帶兩隻 BOSS 的，API 兩隻都回「第 2 階 +7」，遊戲提示框是 12% 不是 24%。
 * 所以階數用「現在帶了幾隻」去數，不用 API 回的 step —— 換寵物之後 API 那個數字就過期了。
 */
const PET_POTENTIAL_STEPS: Record<string, { key: StatKey | null; steps: number[] }> = {
  BOSS怪物傷害: { key: 'bossDamage', steps: [5, 7, 8] },
  // 無視防禦不進戰鬥力，認得就好，不用加
  無視怪物防禦率: { key: null, steps: [5, 7, 8] },
}

/** 同一種效果帶了 count 隻的累計值；認不得的類型回 null */
export function petPotentialTotal(type: string, count: number): number | null {
  const known = PET_POTENTIAL_STEPS[type]
  if (!known) return null
  return known.steps.slice(0, count).reduce((sum, value) => sum + value, 0)
}

export function cashBaseline(
  items: readonly CashItem[],
  now: number = Date.now(),
  /** 寵物的潛能也列在提示框「現金道具」那一行（蓮實測：小佛羅拉 BOSS 第 2 階＝12%） */
  pets: readonly PetInfo[] = [],
): BaselineSource {
  // 遊戲提示框上這一行叫「現金道具」，而且是自己一行，不併在裝備道具裡（蓮的 BOSS 提示框實測）
  const source = emptySource('現金道具')
  const target = { stat: source.flat, attack: source.flat, percent: source.percent }
  for (const item of items ?? []) {
    const expire = item.date_option_expire ? Date.parse(item.date_option_expire) : NaN
    if (Number.isFinite(expire) && expire < now) continue
    for (const option of item.cash_item_option ?? []) {
      const line = `${option.option_type} ${option.option_value}`
      if (!absorbLine(line, target))
        source.unrecognized.push(`時裝 ${item.cash_item_name}：${line}`)
    }
  }

  // 同一種效果有幾隻
  const counts = new Map<string, number>()
  for (const pet of pets ?? []) {
    for (const potential of pet.potentials ?? []) {
      const known = PET_POTENTIAL_STEPS[potential.type]
      // 沒看過的類型，或 API 回的這一階跟我們的表對不上（遊戲改過數字）—— 講出來，不硬套
      if (!known || known.steps[potential.step - 1] !== potential.increase) {
        source.unrecognized.push(
          `寵物 ${pet.name} 的效果：${potential.type} 第 ${potential.step} 階 +${potential.increase}`,
        )
        continue
      }
      counts.set(potential.type, (counts.get(potential.type) ?? 0) + 1)
    }
  }
  for (const [type, count] of counts) {
    const key = PET_POTENTIAL_STEPS[type].key
    const total = petPotentialTotal(type, count)
    if (key && total) addTo(source.percent, key, total)
  }
  return source
}

// ── 稱號 ──────────────────────────────────────────

/**
 * 稱號的數值藏在 title_description 的自由文字裡，一行一條。
 * 來源名稱用稱號本身的名字 —— 遊戲提示框就是這樣列的（「VIP銀牌：6」）。
 *
 * 效果有期限的稱號，過期後只剩外觀，不能算。
 */
export function titleBaseline(
  title: TitleInfo | null | undefined,
  now = new Date(),
): BaselineSource {
  const source = emptySource(title?.title_name || '稱號')
  if (!title) return source

  const expire = title.date_option_expire
  if (expire && expire !== 'expired') {
    const at = new Date(expire)
    if (!Number.isNaN(at.getTime()) && at.getTime() < now.getTime()) return source
  }
  if (expire === 'expired') return source

  // 只有帶「+數字」的行才是效果；說明文字與「可點擊調整ON/OFF」都不是
  const lines = String(title.title_description ?? '')
    .split(/\r?\n/)
    .filter((line) => /[+＋]\s*\d/.test(line))
  absorbLines(lines, source, {
    stat: source.flat,
    attack: source.flat,
    percent: source.percent,
  })
  return source
}

// ── HEXA 屬性 ─────────────────────────────────────

/**
 * 主槽每一級的**累計**值（索引 = 等級）。副槽每級固定加一個單位。
 *
 * 實測驗證過的（同一隻角色的三顆核心，與提示框「HEXA能力值」對得上）：
 *   主屬性  主槽 Lv5 = 600；副槽 Lv6、Lv7 = 600、700　→ 合計 1900 ✓
 *   BOSS    主槽 Lv8 = 13； 副槽 Lv8、Lv10 = 8、10　  → 合計 31 ✓
 *   爆傷    主槽 Lv6 = 2.80；副槽 Lv5、Lv5 = 1.75×2　 → 合計 6.30 ✓
 *
 * 傷害與攻擊力沒有實測資料，是照同一個級距規律（×1、×2、×3、×4）推的。
 */
const growth = (unit: number): number[] => {
  const steps = [1, 1, 1, 1, 2, 2, 2, 3, 3, 4]
  const table = [0]
  for (const step of steps) table.push(table[table.length - 1] + step * unit)
  return table
}

interface HexaStatDef {
  unit: number
  apply: (source: BaselineSource, value: number, mainKey: StatKey) => void
}

/** 鍵用正規化後的名稱（ASCII 小寫），API 實際給的是「boss傷害增加」 */
const HEXA_STATS: Record<string, HexaStatDef> = {
  主要屬性增加: { unit: 100, apply: (s, v, main) => addTo(s.noApply, main, v) },
  boss傷害增加: { unit: 1, apply: (s, v) => addTo(s.percent, 'bossDamage', v) },
  爆擊傷害增加: { unit: 0.35, apply: (s, v) => addTo(s.percent, 'critDamage', v) },
  傷害增加: { unit: 0.75, apply: (s, v) => addTo(s.percent, 'damage', v) },
  攻擊力增加: {
    unit: 5,
    apply: (s, v) => {
      addTo(s.flat, 'attackPower', v)
      addTo(s.flat, 'magicPower', v)
    },
  },
}

/** 已知但不進戰鬥力公式 */
const HEXA_IGNORED = new Set(['無視防禦率增加'])

const round2 = (value: number): number => Math.round(value * 100) / 100

/**
 * 三顆核心同時生效，逐槽加總。
 *
 * mainKey 由呼叫端依職業給 —— 「主要屬性」對主教是 INT。
 * 惡魔復仇者（HP）與傑諾（三屬性）的級距不同，這裡沒有處理。
 */
export function hexaBaseline(cores: readonly HexaStatCore[], mainKey: StatKey): BaselineSource {
  const source = emptySource('HEXA能力值')

  const add = (name: string | null, level: number, isMain: boolean): void => {
    if (!name || !(level > 0)) return
    const key = name.trim().toLowerCase()
    if (HEXA_IGNORED.has(key)) return
    const def = HEXA_STATS[key]
    if (!def) {
      source.unrecognized.push(`HEXA能力值：${name} Lv${level}`)
      return
    }
    const capped = Math.min(level, 10)
    const value = isMain ? growth(def.unit)[capped] : def.unit * capped
    def.apply(source, round2(value), mainKey)
  }

  for (const core of cores ?? []) {
    add(core.main_stat_name, core.main_stat_level, true)
    add(core.sub_stat_name_1, core.sub_stat_level_1, false)
    add(core.sub_stat_name_2, core.sub_stat_level_2, false)
  }

  for (const key of ['critDamage', 'damage'] as const) {
    if (source.percent[key]) source.percent[key] = round2(source.percent[key]!)
  }
  return source
}

// ── 手填：技能、師徒 ───────────────────────────────

const entered = (text: string | undefined): number => Number(String(text ?? '').trim()) || 0

/**
 * 技能也是［基本數值］與［% 數值］裡的一行，所以要當成一條來源加進去，
 * 重建出來的三個數字才會等於遊戲的［套用中的數值］。
 *
 * 公式另外會把它扣掉（遊戲算戰鬥力不含技能）—— 先加進來湊齊面板值、再由公式扣掉，
 * 兩件事不衝突：前者是為了對帳，後者是為了算戰鬥力。
 *
 * 傷害類也要加：新快照的傷害／BOSS／爆傷是用零件加總的（不取面板，面板含 buff），
 * 提示框裡「技能」同樣是其中一行。
 */
export function skillBaseline(manual: ManualInput, slots: StatSlots): BaselineSource {
  const source = emptySource('技能（手填）')
  addTo(source.percent, 'damage', entered(manual.damageSkill))
  addTo(source.percent, 'bossDamage', entered(manual.bossDamageSkill))
  addTo(source.percent, 'critDamage', entered(manual.critDamageSkill))
  addTo(source.flat, slots.main, entered(manual.mainSkillFlat))
  addTo(source.percent, slots.main, entered(manual.mainSkillPercent))
  addTo(source.flat, slots.sub, entered(manual.subSkillFlat))
  addTo(source.percent, slots.sub, entered(manual.subSkillPercent))
  addTo(source.flat, slots.attack, entered(manual.atkSkillFlat))
  addTo(source.percent, slots.attack, entered(manual.atkSkillPercent))
  return source
}

/** 師徒系統沒有 API。提示框裡它自己一行：攻擊力的［基本數值］與 BOSS 傷害各一條 */
export function mentorBaseline(manual: ManualInput, slots: StatSlots): BaselineSource {
  const source = emptySource('師徒系統（手填）')
  addTo(source.flat, slots.attack, entered(manual.mentorAtk))
  addTo(source.percent, 'bossDamage', entered(manual.mentorBossDmg))
  return source
}
