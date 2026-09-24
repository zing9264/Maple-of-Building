// 台服官方方塊機率（fixtures/tmsCubeOfficial.json）的查詢層。
//
// 官方表是「方塊 × 部位群 × 階級 × 屬性 → 同階詞池裡的佔比」。這裡把它查成
// 「某方塊、某部位、某階級的詞池：詞條名 → 佔比」，詞條名跟 potentials.json 的 key 對齊，
// 這樣 app 那邊用 potentialLines() 回查詞條名就能逐條比，不用靠字串猜。
//
// 對不上的字（新部位名、新屬性名）一律丟錯 —— 靜靜漏掉比報錯更糟。

import official from './fixtures/tmsCubeOfficial.json'

export type Tier = 'normal' | 'rare' | 'epic' | 'unique' | 'legendary'
export type PageKey = 'main' | 'additional'

interface OfficialRow {
  tier: Tier
  group: string
  parts: string
  attr: string
  type: string
  probs: Record<string, number>
}
interface OfficialPage {
  updated: string | null
  tierUp: Record<string, Record<string, Record<string, number>>>
  lineRank: Record<string, Record<string, Array<number | null>>>
  cubes: string[]
  rows: OfficialRow[]
}

const PAGES = (official as unknown as { pages: Record<string, OfficialPage> }).pages
export const OFFICIAL_META = {
  fetchedAt: (official as { fetchedAt: string }).fetchedAt,
  source: (official as { source: Record<string, string> }).source,
  updated: Object.fromEntries(Object.entries(PAGES).map(([k, p]) => [k, p.updated])),
}

// ── 部位群 → subcategory ──

const TOKEN: Record<string, string[]> = {
  帽子: ['hat'],
  上衣: ['top'],
  套服: ['overall'],
  下衣: ['bottom'],
  手套: ['gloves'],
  鞋子: ['shoes'],
  披風: ['cape'],
  腰帶: ['belt'],
  肩膀: ['shoulder'],
  肩膀裝飾: ['shoulder'],
  機器心臟: ['heart'],
  胸章: ['badge'],
  墜飾: ['pendant'],
  項鍊: ['pendant'],
  戒指: ['ring'],
  臉部裝飾: ['face'],
  臉飾: ['face'],
  眼睛裝飾: ['eye'],
  眼飾: ['eye'],
  耳環: ['earrings'],
  // 官方的「武器」不分命運與否；命運武器只是數值高一階
  武器: ['primary-weapon', 'destiny-weapon'],
  徽章: ['emblem'],
}

/**
 * 官方的部位群文字 → 我們的 subcategory 清單。
 * 副武器的括號有三種寫法：「(力量之盾, 靈魂戒指除外)」「(包含力量之盾, 靈魂之環)」
 * 「(力量之盾, 靈魂之環)」＝只有那兩件。
 */
export function partsOf(text: string): string[] {
  const out = new Set<string>()
  // 括號只跟在副武器或徽章後面，先抽出來判斷
  const re = /(輔助武器|徽章)\(([^)]*)\)/g
  let rest = text
  for (const m of text.matchAll(re)) {
    rest = rest.replace(m[0], m[1] === '徽章' ? '徽章' : '')
    if (m[1] !== '輔助武器') continue
    if (/除外/.test(m[2])) out.add('secondary-weapon')
    else if (/包含/.test(m[2])) {
      out.add('secondary-weapon')
      out.add('secondary-weapon-other')
    } else out.add('secondary-weapon-other')
  }
  for (const token of rest.split(/[,，、\s]+/).filter(Boolean)) {
    if (token === '輔助武器') {
      out.add('secondary-weapon')
      out.add('secondary-weapon-other')
      continue
    }
    const subs = TOKEN[token]
    if (!subs) throw new Error(`官方部位群裡有看不懂的字：「${token}」（整段：${text}）`)
    subs.forEach((s) => out.add(s))
  }
  return [...out]
}

// ── 屬性名 → 詞條名（potentials.json 的 key） ──

/**
 * 官方跟站方大多同名，差在空白與少數別名。
 * 「被擊中時有一定機率無視傷害」官方沒分「點」與「%」，兩邊都歸到 GUARD 這一類一起比。
 */
const ALIAS: Record<string, string> = {
  最大HP: 'MaxHP',
  最大MP: 'MaxMP',
  '最大HP%': 'MaxHP%',
  '最大MP%': 'MaxMP%',
  總傷害: '總傷害%',
  有一定機率反射所受的傷害: '有一定機率反射所受到的傷害',
  // 附加潛能傳說武器類寫「攻擊力」＋「魔法攻擊力」，沒有「物理攻擊力」—— 就是物理攻擊力
  攻擊力: '物理攻擊力',
}
export const GUARD = '被擊中時有一定機率無視傷害(點或%)'

export function attrKey(attr: string): string {
  const a = attr.replace(/\s+/g, '')
  if (a === '被擊中時有一定機率無視傷害') return GUARD
  return ALIAS[a] ?? a
}
/** 我們的詞條名也要收斂成同一種 key */
export function optionKey(name: string): string {
  if (name === '被擊中時有一定機率無視傷害' || name === '被擊中時有一定機率無視傷害%') return GUARD
  return name
}

// ── 查詢 ──

/** app 的方塊 → 官方頁、欄名、逐排規則表的道具名 */
export const OFFICIAL_CUBE = {
  restore: { page: 'main', column: '恢復', item: '恢復方塊' },
  hexa: { page: 'main', column: '閃炫', item: '閃炫方塊' },
  combine: { page: 'main', column: '結合', item: '結合方塊' },
  additional: { page: 'additional', column: '珍貴附加', item: '珍貴附加方塊' },
  restoreAdditional: { page: 'additional', column: '恢復附加', item: '恢復附加方塊' },
} as const
export type AppCubeId = keyof typeof OFFICIAL_CUBE

/** 官方詞池：詞條 key → 佔比（0～1）。官方沒列這個部位／階級＝null */
export function officialPool(cube: AppCubeId, sub: string, tier: Tier): Map<string, number> | null {
  const { page, column } = OFFICIAL_CUBE[cube]
  const out = new Map<string, number>()
  for (const row of PAGES[page].rows) {
    if (row.tier !== tier || !(column in row.probs)) continue
    if (!partsOf(row.parts).includes(sub)) continue
    const key = attrKey(row.attr)
    out.set(key, (out.get(key) ?? 0) + row.probs[column])
  }
  // 官方把某條設成 0% 也算列出；全部都沒有才算沒資料
  return out.size ? out : null
}

/** 官方逐排同階率。閃炫、結合不分階級 */
export function officialLineRank(cube: AppCubeId, tier: Tier): number[] | null {
  const { page, item } = OFFICIAL_CUBE[cube]
  const table = PAGES[page].lineRank[item]
  const rows = table?.[tier] ?? table?.all
  if (!rows || rows.some((p) => p === null)) return null
  return rows as number[]
}

/** 官方升階率（app 不做升階，只拿來寫進報告） */
export function officialTierUp(cube: AppCubeId): Record<string, Record<string, number>> | null {
  const { page, item } = OFFICIAL_CUBE[cube]
  return PAGES[page].tierUp[item] ?? null
}

/** 官方表裡出現過的所有部位（驗證「每件裝備都有被測到」用） */
export function officialParts(): string[] {
  const out = new Set<string>()
  for (const page of ['main', 'additional'] as const)
    for (const row of PAGES[page].rows) partsOf(row.parts).forEach((s) => out.add(s))
  return [...out].sort()
}
