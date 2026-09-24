// 台服官方方塊機率的查詢層（資料：tmsCubeOdds.json，由 tools/building/fetchTmsCubeOdds.mjs 抓）。
//
// 官方把「方塊 × 部位群 × 階級 × 屬性 → 同階詞池裡的佔比」全部公布了，另有逐排的同階率。
// 屬性名跟 potentials.json 的詞條 key 幾乎同名，所以可以逐條對，不用猜字串。
//
// 驗證用的標準答案是 tests/verify/cube/fixtures/tmsCubeOfficial.json（同一支工具抓的另一份）。
// 兩份分開放，只重抓一邊時 npm run verify:cube 會看得出差異。

import official from './tmsCubeOdds.json'

export type OfficialTier = 'normal' | 'rare' | 'epic' | 'unique' | 'legendary'

interface OfficialRow {
  tier: OfficialTier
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

const DATA = official as unknown as {
  fetchedAt: string
  source: Record<string, string>
  pages: Record<string, OfficialPage>
}
const PAGES = DATA.pages

export const TW_ODDS_META = {
  fetchedAt: DATA.fetchedAt,
  /** 官方頁自己標的最後更新日 */
  updated: Object.fromEntries(Object.entries(PAGES).map(([key, page]) => [key, page.updated])),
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
  // 官方的「武器」不分命運與否；命運武器只是同一條詞數值高一階
  武器: ['primary-weapon', 'destiny-weapon'],
  徽章: ['emblem'],
}

/** 官方的部位群文字 → 我們的 subcategory 清單 */
export function partsOf(text: string): string[] {
  const out = new Set<string>()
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
    for (const sub of TOKEN[token] ?? []) out.add(sub)
  }
  return [...out]
}

// ── 屬性名 → 詞條 key ──

const ALIAS: Record<string, string> = {
  最大HP: 'MaxHP',
  最大MP: 'MaxMP',
  '最大HP%': 'MaxHP%',
  '最大MP%': 'MaxMP%',
  總傷害: '總傷害%',
  有一定機率反射所受的傷害: '有一定機率反射所受到的傷害',
  攻擊力: '物理攻擊力',
}
/** 官方沒分「無視幾點傷害」與「無視幾%傷害」，兩邊併成同一類一起算 */
export const GUARD = '被擊中時有一定機率無視傷害(點或%)'

export function attrKey(attr: string): string {
  const a = attr.replace(/\s+/g, '')
  return a === '被擊中時有一定機率無視傷害' ? GUARD : (ALIAS[a] ?? a)
}
/** 我們的詞條名收斂成同一種 key */
export function optionKey(name: string): string {
  return name === '被擊中時有一定機率無視傷害' || name === '被擊中時有一定機率無視傷害%'
    ? GUARD
    : name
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
export type OfficialCubeId = keyof typeof OFFICIAL_CUBE

/**
 * 同一個詞條 key 官方可能列好幾列（冷卻 −1 秒 6.98%、−2 秒 4.65% 都叫「減少所有技能冷卻時間」）。
 * 這裡保留每一列，讓上層照「數值越大越稀有」去配對，不要平分。
 */
export function officialPoolRows(
  cube: OfficialCubeId,
  subcategory: string,
  tier: OfficialTier,
): Map<string, number[]> | null {
  const { page, column } = OFFICIAL_CUBE[cube]
  const out = new Map<string, number[]>()
  for (const row of PAGES[page].rows) {
    if (row.tier !== tier || !(column in row.probs)) continue
    if (!partsOf(row.parts).includes(subcategory)) continue
    const key = attrKey(row.attr)
    out.set(key, [...(out.get(key) ?? []), row.probs[column]])
  }
  return out.size ? out : null
}

/** 官方詞池：詞條 key → 同階池裡的佔比（0～1）。官方沒列這個部位／階級＝null */
export function officialPool(
  cube: OfficialCubeId,
  subcategory: string,
  tier: OfficialTier,
): Map<string, number> | null {
  const { page, column } = OFFICIAL_CUBE[cube]
  const out = new Map<string, number>()
  for (const row of PAGES[page].rows) {
    if (row.tier !== tier || !(column in row.probs)) continue
    if (!partsOf(row.parts).includes(subcategory)) continue
    const key = attrKey(row.attr)
    out.set(key, (out.get(key) ?? 0) + row.probs[column])
  }
  return out.size ? out : null
}

/**
 * 官方升階機率：這顆方塊在這一階洗一次，洗完各階級的機率。
 *
 * 洗詞條跟升階是同一顆方塊的兩件事 —— 先決定階級、再抽詞。所以「從稀有洗到傳說」
 * 不是洗詞的機率問題，而是這張表的問題（珍貴附加：稀有→罕見 4.76%、罕見→獨特 1.96%、
 * 獨特→傳說 0.5%，一路上去期望 272 顆）。
 */
export function officialTierUp(
  cube: OfficialCubeId,
  from: OfficialTier,
): Record<string, number> | null {
  const { page, item } = OFFICIAL_CUBE[cube]
  return PAGES[page].tierUp[item]?.[from] ?? null
}

/** 官方逐排同階率（第 1、2、3…排各自出同階的機率）。閃炫、結合不分階級 */
export function officialLineRank(cube: OfficialCubeId, tier: OfficialTier): number[] | null {
  const { page, item } = OFFICIAL_CUBE[cube]
  const table = PAGES[page].lineRank[item]
  const rows = table?.[tier] ?? table?.all
  if (!rows || rows.some((p) => p === null)) return null
  return rows as number[]
}
