// 「裝備道具」那一行攤開來看。
//
// 遊戲的提示框只給到「裝備道具 210%」，我們的加總是 195% 的時候，光看這一行找不到
// 差在哪。這裡把它攤成一件一件、一組一組：哪件裝備、哪一層（基底／星力／潛能…）、
// 哪組套裝、武器上的靈魂、寵物、時裝各貢獻多少。
//
// 這個軟體遇到的錯幾乎都是特例 —— 某個職業的武器沒被認成套裝、某種新部位、
// 某條沒看過的詞條。特例只有遇到了才知道，所以每個數字都要能追到來源，
// 而且「我們沒看懂的」「我們跟 API 數的不一樣的」要主動攤在畫面上。

import { NO_PERCENT_PARTS, type BaselineSource } from '@/building/core/baseline'
import type { EquipmentBreakdown, EquipmentPart } from '@/building/core/equipmentDelta'
import { normalizeLayer } from '@/building/core/gearAdapters'
import { toSlot } from '@/building/core/familiarImport'
import { familiarEffect, familiarLineFromApi } from '@/building/data/familiarLines'
import type { EquipmentItem, FamiliarData } from '@/building/services/nexonApi'
import type { StatKey } from '@/building/core/optionParser'

export type Bucket = 'flat' | 'percent' | 'noApply'

export interface DetailLine {
  kind: 'item' | 'soul' | 'set' | 'other'
  label: string
  /** 部位／件數／靈魂的原文 */
  detail: string
  value: number
  /** 道具才有：這個數字是哪幾層加出來的（「基底 30 ＋ 潛能 35」） */
  layers: string
}

const round2 = (value: number): number => Math.round(value * 100) / 100

/** 遊戲併進「裝備道具」的其他來源 */
const LUMPED = (label: string): boolean =>
  label === '寵物' || label === '靈魂武器' || label.startsWith('寶石')

/**
 * 「裝備道具」在某個屬性、某個桶子裡的組成。加起來一定等於逐行對照上那一行 ——
 * 兩邊都是從同一批零件加出來的。
 */
export function equipmentDetail(
  breakdown: EquipmentBreakdown,
  sources: readonly BaselineSource[],
  key: StatKey,
  bucket: Bucket,
): DetailLine[] {
  const lines: DetailLine[] = []

  // 吃 ％ 的裝備只會出現在基本數值與 ％ 數值；％未套用那一段只有寶石
  if (bucket !== 'noApply') {
    for (const part of breakdown.parts) {
      const value = Number(part.stats[bucket][key] ?? 0)
      if (!value) continue
      const layers = (part.layers ?? [])
        .map((layer) => ({ label: layer.label, value: Number(layer.stats[bucket][key] ?? 0) }))
        .filter((layer) => layer.value)
        .map((layer) => `${layer.label} ${round2(layer.value)}`)
        .join(' ＋ ')
      lines.push({
        kind: part.kind,
        label: part.label,
        detail: part.detail,
        value: round2(value),
        layers,
      })
    }
  }

  for (const source of sources) {
    if (!LUMPED(source.label)) continue
    const value = Number(source[bucket][key] ?? 0)
    if (!value) continue
    lines.push({ kind: 'other', label: source.label, detail: '', value: round2(value), layers: '' })
  }

  const order = { set: 0, soul: 1, other: 2, item: 3 } as const
  return lines.sort((a, b) => order[a.kind] - order[b.kind] || b.value - a.value)
}

/** 套裝件數我們數的跟 API 回報的不一樣 —— 不一定是錯（API 本來就會錯），但值得看一眼 */
export function setCountMismatches(breakdown: EquipmentBreakdown): string[] {
  return breakdown.sets
    .filter((set) => set.apiCount !== null && set.apiCount !== set.count)
    .map((set) => `${set.name}：我們數到 ${set.count} 件，API 回報 ${set.apiCount} 件`)
}

// ── 道具盤點：哪些算進去了、哪些沒有 ─────────────────────

export interface ItemAudit {
  slot: string
  name: string
  icon: string
  /** 算進去的能力值（只列跟戰鬥力有關的） */
  counted: string
  /** 這件道具上有、但我們沒算的東西，以及為什麼 */
  skipped: string[]
  /** 需要人看一眼的：看不懂的詞條、分層加不回總數 */
  problems: string[]
}

const AUDIT_KEYS: ReadonlyArray<[StatKey, string]> = [
  ['str', 'STR'],
  ['dex', 'DEX'],
  ['int', 'INT'],
  ['luk', 'LUK'],
  ['attackPower', '攻擊力'],
  ['magicPower', '魔攻'],
  ['damage', '傷害'],
  ['bossDamage', 'BOSS'],
  ['critDamage', '爆傷'],
]

function statsText(stats: EquipmentPart['stats']): string {
  const out: string[] = []
  for (const [key, label] of AUDIT_KEYS) {
    const flat = Number(stats.flat[key] ?? 0)
    const percent = Number(stats.percent[key] ?? 0)
    if (flat) out.push(`${label} +${round2(flat)}`)
    if (percent) out.push(`${label} +${round2(percent)}%`)
  }
  const ignore = stats.multiplicative.ignoreDefense ?? []
  if (ignore.length) out.push(`無視 ${ignore.join('/')}%`)
  return out.join('、')
}

/**
 * 逐件盤點身上的道具。
 *
 * 「分層加不回總數」是最重要的一項檢查：我們是拿基底／星力／卷軸／星火四層加總，
 * 不是直接用 API 的總數值（這樣才能在製作台改其中一層）。哪天遊戲多了第五層
 * （卓越強化之類），四層加起來就會少一塊，而且不會有任何錯誤訊息。
 */
export function auditItems(
  equipment: readonly EquipmentItem[],
  breakdown: EquipmentBreakdown,
): ItemAudit[] {
  const queue = new Map<string, EquipmentPart[]>()
  for (const part of breakdown.parts) {
    if (part.kind !== 'item') continue
    const key = `${part.label}|${part.detail}`
    queue.set(key, [...(queue.get(key) ?? []), part])
  }

  return equipment.map((item) => {
    const part = queue.get(`${item.item_name}|${item.item_equipment_part}`)?.shift()
    const skipped: string[] = []
    const problems: string[] = []

    const soulPower = Number(
      (item as { soul_weapon_power_increase?: string }).soul_weapon_power_increase,
    )
    if (soulPower) {
      skipped.push(
        `靈魂共鳴 攻擊力/魔力 +${soulPower}：遊戲列在「技能」那一行，跟著你抄的技能一起處理`,
      )
    }
    const ring = Number((item as { special_ring_level?: number }).special_ring_level)
    if (ring) skipped.push(`特殊戒指技能 Lv.${ring}：主動技能，不進面板`)

    const layers = [
      item.item_base_option,
      item.item_starforce_option,
      item.item_etc_option,
      item.item_add_option,
    ].map((layer) => normalizeLayer(layer))
    const layered = layers.some((layer) => Object.keys(layer).length)
    if (layered) {
      const total = normalizeLayer(item.item_total_option)
      const gaps: string[] = []
      for (const key of new Set([...Object.keys(total), ...layers.flatMap(Object.keys)])) {
        const k = key as keyof typeof total
        const sum = layers.reduce((acc, layer) => acc + Number(layer[k] ?? 0), 0)
        const gap = Number(total[k] ?? 0) - sum
        if (gap) gaps.push(`${key} ${gap > 0 ? '+' : ''}${gap}`)
      }
      if (gaps.length)
        problems.push(`分層加不回 API 的總數值，差 ${gaps.join('、')}（有我們不知道的層）`)
    }

    for (const line of part?.stats.unrecognized ?? []) problems.push(`看不懂的詞條：${line}`)
    if (!part && !NO_PERCENT_PARTS.has(item.item_equipment_part)) {
      problems.push('這件沒有進到加總裡')
    }

    return {
      slot: item.item_equipment_slot,
      name: item.item_name,
      icon: item.item_icon ?? '',
      counted: part
        ? statsText(part.stats)
        : NO_PERCENT_PARTS.has(item.item_equipment_part)
          ? '固定值進［% 未套用］（不吃 %）'
          : '',
      skipped,
      problems,
    }
  })
}

/** 每個來源各給了什麼，一行講完 */
export function sourceSummary(source: BaselineSource): string {
  const out: string[] = []
  for (const [key, label] of AUDIT_KEYS) {
    const flat = Number(source.flat[key] ?? 0)
    const percent = Number(source.percent[key] ?? 0)
    const noApply = Number(source.noApply[key] ?? 0)
    if (flat) out.push(`${label} +${round2(flat)}`)
    if (percent) out.push(`${label} +${round2(percent)}%`)
    if (noApply) out.push(`${label} +${round2(noApply)}（不吃%）`)
  }
  return out.join('、')
}

// ── 萌獸盤點 ─────────────────────────────────────────

export interface FamiliarAudit {
  name: string
  /** API 說牠在哪：召喚中／羈絆第 N 格／沒上場 */
  place: string
  /** API 的原始詞條 */
  lines: string[]
  /** 我們算進去的部分；沒上場或沒有會進面板的詞條就是空字串 */
  counted: string
  problems: string[]
}

/** 目前有上場的萌獸（我們這邊的認定）：名稱 → 位置 */
export type ActiveFamiliars = ReadonlyMap<string, 'summon' | 'bond'>

/**
 * 拿 API 的萌獸資料逐隻對我們的上場名單。
 *
 * 這一項檢查存在的理由：羈絆萌獸曾經整批沒被收進來（familiar_state 是 linked 而不是
 * registered），戰鬥力少了 INT 8%，而畫面上一點跡象都沒有 —— 因為沒收到的東西
 * 不會出現在任何清單裡。所以要從 API 那一邊往回對：API 說上場的，我們有沒有算。
 */
export function auditFamiliars(data: FamiliarData, active: ActiveFamiliars): FamiliarAudit[] {
  const audits = data.entries.map((entry) => {
    const name = String(entry.familiar_name ?? '').trim()
    const apiSlot = toSlot(entry, data.linkSlots)
    const expired =
      apiSlot === null &&
      entry.slot_id &&
      entry.slot_id !== 'not link' &&
      entry.summoned_flag !== 'true'
    const place =
      apiSlot === 'summon'
        ? '召喚中'
        : apiSlot === 'bond'
          ? `羈絆 第 ${entry.slot_id} 格`
          : expired
            ? `羈絆 第 ${entry.slot_id} 格（格子已過期，不生效）`
            : '沒上場'

    const counted: string[] = []
    const problems: string[] = []
    const lines = (entry.option ?? []).map((option) => {
      const value = Number(option.option_value) || 0
      const lineName = familiarLineFromApi(option.option_name ?? '')
      const effect = familiarEffect(lineName, value)
      if (effect && apiSlot) counted.push(`${lineName} ${value}`)
      return `${option.option_name} ${option.option_value}`
    })

    const ours = active.get(name) ?? null
    if (apiSlot && !ours) problems.push('API 說牠上場了，但我們沒有算進去')
    if (!apiSlot && ours) problems.push('API 說牠沒上場，但我們這邊讓牠上場了（手動調過？）')

    return { name, place, lines, counted: ours ? counted.join('、') : '', problems }
  })

  const known = new Set(audits.map((audit) => audit.name))
  for (const slot of data.linkSlots) {
    const name = String(slot.familiar_name ?? '').trim()
    if (name && !known.has(name)) {
      audits.push({
        name,
        place: `羈絆 第 ${slot.slot_id} 格`,
        lines: [],
        counted: '',
        problems: ['羈絆格上有這隻，但 API 的萌獸清單裡沒有牠的詞條 —— 沒辦法算'],
      })
    }
  }

  // 上場的排前面
  return audits.sort((a, b) => Number(b.place !== '沒上場') - Number(a.place !== '沒上場'))
}

// ── 對帳差額換算 ─────────────────────────────────────

/**
 * 面板跟重建值差了一截的時候，把差額換算回「少了多少基本數值／多少 %」。
 *
 * 光說「攻擊力差 57」沒有線索；說「等於基本數值 +35」就知道該去找一個給 35 攻擊力的東西
 * （蓮實測：API 面板 3,831、遊戲與重建都是 3,774 —— 差的 57 正好是基本數值 +35，
 * 是同步當下身上一個 +35 攻擊力的 buff，不是算錯）。
 *
 * 找不到整數解就回空字串：那代表差額不是單一來源造成的，硬湊一個數字只會誤導。
 */
export function explainGap(
  totals: { flat: number; percent: number; noApply: number },
  panel: number,
): string {
  const rebuild = (flat: number, percent: number): number =>
    Math.floor(flat * (1 + percent / 100)) + totals.noApply
  const gap = panel - rebuild(totals.flat, totals.percent)
  if (!gap) return ''

  const hints: string[] = []
  const step = gap > 0 ? 1 : -1
  for (let d = step; Math.abs(d) <= 3000; d += step) {
    const value = rebuild(totals.flat + d, totals.percent)
    if (value === panel) {
      hints.push(`［基本數值］${d > 0 ? '+' : ''}${d}`)
      break
    }
    if ((value - panel) * step > 0) break
  }
  for (let p = step; Math.abs(p) <= 200; p += step) {
    const value = rebuild(totals.flat, totals.percent + p)
    if (value === panel) {
      hints.push(`［% 數值］${p > 0 ? '+' : ''}${p}%`)
      break
    }
    if ((value - panel) * step > 0) break
  }
  if (gap % 1 === 0 && totals.flat > 0) hints.push(`［% 未套用數值］${gap > 0 ? '+' : ''}${gap}`)
  return hints.join('　或　')
}

/**
 * 攻擊力的差額是不是剛好就是靈魂武器共鳴的那一份。
 *
 * API 的面板攻擊力有把共鳴算進去；遊戲的屬性視窗卻不一定有（蓮實測：靈魂 Lv.15 → +35，
 * API 連查三次都是 3,831，遊戲畫面與我們的重建一直是 3,774，其餘每一項完全相同）。
 * 這種差額不是算錯，也不是 buff，而且戰鬥力不含它 —— 對帳不該因為它一直亮黃燈。
 */
export function soulExplainsGap(
  totals: { flat: number; percent: number; noApply: number },
  panel: number,
  resonance: number,
): boolean {
  if (resonance <= 0) return false
  const withSoul = Math.floor((totals.flat + resonance) * (1 + totals.percent / 100))
  return withSoul + totals.noApply === panel
}
