// 台服官方方塊機率：抓 beanfun 公告頁，解析成 tests/verify/cube/fixtures/tmsCubeOfficial.json。
//
//   node tools/building/fetchTmsCubeOdds.mjs
//
// 這是方塊機率驗證的「標準答案」。官方把每個方塊、每個部位群、每個階級、每種屬性在
// 同階詞池裡的佔比都公布了（另有升階率與逐排同階率）。頁面是伺服器端渲染的 HTML 表格，
// 用 jsdom 展開 rowspan／colspan 就能解析，不用爬 JS。
//
// 三頁：
//   8421 裝備潛能強化方塊（恢復、閃耀鏡射、閃炫、新對等、結合）
//   8422 裝備附加潛能強化方塊（珍貴附加、恢復附加、閃亮附加、絕對附加、結合附加）
//   8630 裝備潛能強化方塊(其他)（工匠、名匠）
//
// 只抽資料、不詮釋：屬性名照官方原字存，對到我們的詞條種類是測試那邊的事
// （tests/verify/cube/official.ts）。官方頁若改版導致表格結構變了，這裡會直接丟錯。

import fs from 'node:fs'
import path from 'node:path'
import { JSDOM } from 'jsdom'

const PAGES = { 8421: 'main', 8422: 'additional', 8630: 'craftsman' }
const URL = (id) => `https://maplestory-event.beanfun.com/eventad/eventad?eventadid=${id}`
/**
 * 兩份同樣內容，用途不同：
 *   tests/…/fixtures 是驗證用的標準答案（凍住的快照）
 *   src/building/data 是 app 實際拿來算機率的資料
 * 分成兩個檔，只重抓其中一邊時測試才會看得出差異。
 */
const OUT = path.resolve('tests/verify/cube/fixtures/tmsCubeOfficial.json')
const APP_OUT = path.resolve('src/building/data/tmsCubeOdds.json')

const TIER = {
  普通等級: 'normal',
  特殊等級: 'rare',
  稀有等級: 'epic',
  罕見等級: 'unique',
  傳說等級: 'legendary',
}
const TIER_SHORT = { 普通: 'normal', 特殊: 'rare', 稀有: 'epic', 罕見: 'unique', 傳說: 'legendary' }

/** 表格展開成二維陣列（rowspan／colspan 複製到每一格） */
function grid(table) {
  const g = []
  ;[...table.rows].forEach((tr, r) => {
    g[r] ??= []
    let c = 0
    for (const td of tr.cells) {
      while (g[r][c] !== undefined) c++
      const text = td.textContent.replace(/\s+/g, ' ').trim()
      for (let i = 0; i < (td.rowSpan || 1); i++)
        for (let j = 0; j < (td.colSpan || 1); j++) {
          g[r + i] ??= []
          g[r + i][c + j] = text
        }
      c += td.colSpan || 1
    }
  })
  return g
}

const pct = (s) => (s && s.includes('%') ? Number.parseFloat(s) / 100 : null)

/** 升階率表：道具 → { rare: {rare, epic, unique, legendary}, epic: {...}, unique: {...} } */
function parseTierUp(g) {
  const from = g[1]
  const to = g[2]
  const out = {}
  for (const row of g.slice(3)) {
    // 附加潛能頁的逐排同階率接在同一張表下面，到那裡就停
    if (row.includes('第一排')) break
    const name = row[0]
    if (!name || name === '道具名稱') continue
    const rec = {}
    for (let c = 1; c < row.length; c++) {
      const f = TIER[from[c]]
      const t = TIER_SHORT[to[c]]
      const p = pct(row[c])
      if (!f || !t || p === null) continue
      ;(rec[f] ??= {})[t] = p
    }
    if (Object.keys(rec).length) out[name] = rec
  }
  return out
}

/**
 * 逐排同階率表。表頭是「第一排、第二排_特殊、第三排_特殊、第二排_稀有…」，
 * 每組兩欄（同一等級、下位等級）。回傳 道具 → 階級 → [第一排, 第二排, 第三排] 的同階率。
 * 第一排不分階級，套到每一階。
 */
function parseLineRank(g) {
  const out = {}
  let head = null
  for (const row of g) {
    if (row.includes('第一排')) {
      head = row
      continue
    }
    if (!head || row[0] === '道具名稱' || !row[0]) continue
    const rec = (out[row[0]] ??= {})
    const first = pct(row[head.indexOf('第一排')])
    for (let c = 1; c < row.length; c += 1) {
      const m = head[c]?.match(/^第(二|三)排_(\S+)$/)
      if (!m || head[c - 1] === head[c]) continue // 每組兩欄，只讀同一等級那欄
      const tier = TIER_SHORT[m[2]]
      const p = pct(row[c])
      if (!tier || p === null) continue
      rec[tier] ??= [first, null, null]
      rec[tier][m[1] === '二' ? 1 : 2] = p
    }
  }
  return out
}

/** 「類別／相同等級／低階等級（／潛能設定機率）」這種單一方塊的小表（閃炫、結合） */
function parseSmallLineRank(g) {
  return g
    .slice(1)
    .filter((r) => /^第.個$/.test(r[0]))
    .map((r) => pct(r[1]))
}

/** 詞池佔比表：大分類、小分類、屬性、類型、各方塊… */
function parsePools(g) {
  const cubes = g[0].slice(4)
  const rows = []
  let tier = null
  for (const row of g.slice(1)) {
    if (TIER[row[0]] && row.every((c) => c === row[0])) {
      tier = TIER[row[0]]
      continue
    }
    if (!tier || !row[2]) continue
    const probs = {}
    cubes.forEach((cube, i) => {
      const p = pct(row[4 + i])
      if (p !== null) probs[cube] = p
    })
    rows.push({ tier, group: row[0], parts: row[1], attr: row[2], type: row[3], probs })
  }
  return { cubes, rows }
}

const result = {
  source: Object.fromEntries(Object.keys(PAGES).map((id) => [PAGES[id], URL(id)])),
  note: '台服官方方塊機率公告。由 tools/building/fetchTmsCubeOdds.mjs 產生，請勿手改。',
  fetchedAt: new Date().toISOString(),
  pages: {},
}

for (const [id, key] of Object.entries(PAGES)) {
  const html = await fetch(URL(id)).then((r) => {
    if (!r.ok) throw new Error(`${id}：HTTP ${r.status}`)
    return r.text()
  })
  const doc = new JSDOM(html).window.document
  const tables = [...doc.querySelectorAll('table')].map(grid)
  const find = (pred, what) => {
    const t = tables.find(pred)
    if (!t) throw new Error(`${id}：找不到${what}，官方頁可能改版了`)
    return t
  }

  const tierUpTable = find((g) => g[0]?.[1] === '等級上升機率', '升階率表')
  const poolTable = find((g) => g[0]?.[2] === '屬性' && g[0]?.[3] === '類型', '詞池佔比表')
  // 逐排同階率：主潛能在獨立的表，附加潛能接在升階率表下面
  const lineRankTable =
    tables.find((g) => g[0]?.[0] === '裝備潛能等級套用規則') ??
    (tierUpTable.some((r) => r.includes('第一排')) ? tierUpTable : null)
  const updated = tables.find((g) => /^\d{4}\/\d{2}\/\d{2}/.test(g[0]?.[0] ?? ''))

  const page = {
    updated: updated ? `${updated[0][0]} ${updated[1]?.[0] ?? ''}`.trim() : null,
    tierUp: parseTierUp(tierUpTable),
    lineRank: lineRankTable ? parseLineRank(lineRankTable) : {},
    ...parsePools(poolTable),
  }
  // 閃炫、結合方塊（主潛能頁）各有一張小表
  const small = tables.filter((g) => g[0]?.[0] === '類別' && g[0]?.[1] === '相同等級')
  if (key === 'main' && small.length >= 2) {
    page.lineRank['閃炫方塊'] = { all: parseSmallLineRank(small[0]) }
    page.lineRank['結合方塊'] = { all: parseSmallLineRank(small[1]) }
  }
  result.pages[key] = page
  console.log(
    `${id} ${key}：${page.rows.length} 條、方塊 ${page.cubes.join('／')}、更新 ${page.updated ?? '?'}`,
  )
}

fs.mkdirSync(path.dirname(OUT), { recursive: true })
fs.writeFileSync(OUT, JSON.stringify(result, null, 1) + '\n')
console.log(`→ ${path.relative(process.cwd(), OUT)}`)
fs.writeFileSync(APP_OUT, JSON.stringify(result, null, 1) + '\n')
console.log(`→ ${path.relative(process.cwd(), APP_OUT)}`)
