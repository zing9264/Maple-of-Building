// 方塊機率驗證報告：把 records.*.json 整理成 report.md（同一個資料夾）。
//
//   node tools/building/cubeReport.mjs [紀錄資料夾]
//
// 不給資料夾就用 reports/cube-verification 底下最新的那一個。
// 每個 spec 檔寫一份 records.<suite>.json，這支合併成 records.json 再產報告。
// 報告只整理、不判讀以外的東西：每一個數字都從紀錄來，要追細節回去翻那份。

import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve('reports/cube-verification')
/** 一個資料夾裡的各 spec 紀錄檔（records.json 是合併產物，不算） */
const recordFiles = (d) =>
  fs
    .readdirSync(d)
    .filter((f) => /^records\..+\.json$/.test(f))
    .sort()
    .map((f) => path.join(d, f))
const dir =
  process.argv[2] ??
  path.join(
    ROOT,
    fs
      .readdirSync(ROOT)
      .filter((d) => recordFiles(path.join(ROOT, d)).length > 0)
      .sort()
      .at(-1),
  )
const suites = recordFiles(dir).map((f) => JSON.parse(fs.readFileSync(f, 'utf8')))
const records = suites.flatMap((s) => s.records)
const meta = Object.assign({}, ...suites.map((s) => s.meta))
// 合併版留一份給人翻
fs.writeFileSync(path.join(dir, 'records.json'), JSON.stringify({ meta, records }, null, 1) + '\n')

const pct = (p) => `${(p * 100).toFixed(2)}%`
const TIER = { rare: '特殊', epic: '稀有', unique: '罕見', legendary: '傳說', '*': '—' }
const CHECKS = ['A 詞池佔比', 'B 逐排同階率', 'C 抽樣器', 'D 成功機率']
const count = (rs) => ({
  pass: rs.filter((r) => r.status === 'pass').length,
  fail: rs.filter((r) => r.status === 'fail').length,
  skip: rs.filter((r) => r.status === 'skip').length,
})
const cell = (rs) => {
  if (!rs.length) return '—'
  const c = count(rs)
  const mark = c.fail === 0 ? '✅' : c.pass === 0 ? '❌' : '⚠️'
  return `${mark} ${c.pass}/${rs.length}`
}

const parts = [...new Set(records.filter((r) => r.sub !== '*').map((r) => r.part))]
const cubes = [...new Set(records.filter((r) => r.cube !== '*').map((r) => r.cube))]
const total = count(records)

const out = []
const w = (s = '') => out.push(s)

w('# 方塊機率驗證報告')
w()
w(`- 執行時間：${new Date(meta.ranAt).toLocaleString('zh-TW', { hour12: false })}`)
w(
  `- 標準答案：台服官方公告（抓取於 ${new Date(meta.official.fetchedAt).toLocaleString('zh-TW', { hour12: false })}）`,
)
for (const [k, url] of Object.entries(meta.official.source))
  w(`  - ${k}：${url}（頁面標示更新：${meta.official.updated[k] ?? '未標示'}）`)
w(
  `- 裝備等級：${meta.level}；詞池容許誤差：±${(meta.poolTolerance * 100).toFixed(2)} 個百分點；抽樣次數：${meta.samples.toLocaleString()}`,
)
w(`- 紀錄：\`records.json\`（每一項的完整數字）、\`vitest.json\`（測試框架原始輸出）`)
w()
w(`**總計 ${records.length} 項：通過 ${total.pass}、失敗 ${total.fail}、略過 ${total.skip}。**`)
w()

w('## 四種檢查')
w()
w('| 檢查 | 驗什麼 | 通過 | 失敗 | 略過 |')
w('|---|---|---|---|---|')
const WHAT = {
  'A 詞池佔比': '同階池裡每種詞條的佔比 = 官方公告（資料對不對）',
  'B 逐排同階率': '每一排出同階的機率 = 官方公告（資料對不對）',
  'C 抽樣器': 'rollLines 抽樣分布 = app 自己的理論機率（程式有沒有照資料抽）',
  'D 成功機率': 'successChance 精確解 = 蒙地卡羅模擬（估算公式對不對）',
}
for (const check of CHECKS) {
  const c = count(records.filter((r) => r.check === check))
  w(`| ${check} | ${WHAT[check]} | ${c.pass} | ${c.fail} | ${c.skip} |`)
}
w()

w('## 每件裝備 × 每顆方塊')
w()
w('格子是「通過數／項數」，A、B 各含四個階級，C、D 只測傳說。✅ 全過、⚠️ 部分、❌ 全不過。')
w()
for (const check of CHECKS) {
  w(`### ${check}`)
  w()
  w(`| 裝備 | ${cubes.join(' | ')} |`)
  w(`|---|${cubes.map(() => '---').join('|')}|`)
  for (const part of parts)
    w(
      `| ${part} | ${cubes.map((cube) => cell(records.filter((r) => r.part === part && r.cube === cube && r.check === check))).join(' | ')} |`,
    )
  w()
}

w('## 各方塊詞池跟官方差多少（A，總變異距離）')
w()
w('總變異距離＝兩個分布「放錯位置的機率」有多少：0% 完全一樣，100% 完全不同。取各部位平均與最大。')
w()
w(`| 方塊 | ${['rare', 'epic', 'unique', 'legendary'].map((t) => TIER[t]).join(' | ')} |`)
w('|---|---|---|---|---|')
for (const cube of cubes) {
  const cells = ['rare', 'epic', 'unique', 'legendary'].map((tier) => {
    const v = records
      .filter((r) => r.cube === cube && r.tier === tier && r.check === 'A 詞池佔比' && r.detail)
      .map((r) => r.detail.tvd)
    if (!v.length) return '—'
    return `${pct(v.reduce((a, b) => a + b, 0) / v.length)}（最大 ${pct(Math.max(...v))}）`
  })
  w(`| ${cube} | ${cells.join(' | ')} |`)
}
w()

w('## 只出現在其中一邊的詞條')
w()
w('app 有、官方沒有＝app 會洗出遊戲裡洗不到的詞；官方有、app 沒有＝app 永遠洗不到。')
w()
const only = new Map()
for (const r of records.filter((r) => r.check === 'A 詞池佔比' && r.detail))
  for (const row of r.detail.rows) {
    if (!row.onlyIn) continue
    const key = `${row.onlyIn === 'app' ? 'app 有、官方沒有' : '官方有、app 沒有'}｜${row.key}｜${TIER[r.tier]}`
    const entry = only.get(key) ?? { parts: new Set(), cubes: new Set(), p: 0 }
    entry.parts.add(r.part)
    entry.cubes.add(r.cube)
    entry.p = Math.max(entry.p, row.onlyIn === 'app' ? row.app : row.official)
    only.set(key, entry)
  }
w('| 哪一邊 | 詞條 | 階級 | 部位 | 方塊 | 佔比（最大） |')
w('|---|---|---|---|---|---|')
for (const [key, e] of [...only].sort()) {
  const [side, name, tier] = key.split('｜')
  w(
    `| ${side} | ${name} | ${tier} | ${[...e.parts].join('、')} | ${[...e.cubes].join('、')} | ${pct(e.p)} |`,
  )
}
if (!only.size) w('| — | 沒有 | | | | |')
w()

w('## B 逐排同階率不符的地方')
w()
const bFails = new Map()
for (const r of records.filter((r) => r.check === 'B 逐排同階率' && r.status === 'fail')) {
  const key = `${r.cube}｜${TIER[r.tier]}｜${r.summary}`
  bFails.set(key, [...(bFails.get(key) ?? []), r.part])
}
w('| 方塊 | 階級 | 官方 vs app | 部位 |')
w('|---|---|---|---|')
for (const [key, ps] of bFails) {
  const [cube, tier, summary] = key.split('｜')
  w(
    `| ${cube} | ${tier} | ${summary} | ${ps.length >= parts.length - 1 ? `全部（${ps.length}）` : ps.join('、')} |`,
  )
}
w()

w('## 官方有、但 app 沒有做的部分（不在測試範圍）')
w()
w('- **升階（跳框）**：app 不做升階，官方升階率如下，只列出供參考。')
for (const [cube, table] of Object.entries(meta.officialTierUp)) {
  if (!table) continue
  const name = meta.appCubes.find((c) => c.id === cube)?.name ?? cube
  const parts = Object.entries(table).map(
    ([from, to]) =>
      `${TIER[from]}→${Object.entries(to)
        .filter(([t]) => t !== from)
        .map(([t, p]) => `${TIER[t]} ${pct(p)}`)
        .join('、')}`,
  )
  w(`  - ${name}：${parts.join('；')}`)
}
w(
  '- **app 沒有的方塊**：閃耀鏡射、新對等、閃亮附加、絕對附加、結合附加、工匠、名匠 —— 官方有公布，app 沒有提供，所以沒測。',
)
w()

const answers = records.filter((r) => r.check === '答案卷 期望顆數')
if (answers.length) {
  const c = count(answers)
  w('## 答案卷：跟巴哈那篇的期望顆數對帳')
  w()
  w(`- 文章：[${meta.article.title}](${meta.article.url})`)
  w(
    `- ${meta.articleCases} 個目標 × 2 種方塊 = ${answers.length} 格：吻合 ${c.pass}、不合 ${c.fail}`,
  )
  w(
    '- 混階目標（次頂 13+13+10、次次頂 33%）文章沒寫「全屬算幾分」，這幾格比的是區間：我們（算全屬）≦ 文章 ≦ 我們（不算全屬）',
  )
  w()
  w('| 表格 | 目標 | 方塊 | 我們 | 文章 | |')
  w('| --- | --- | --- | ---: | ---: | :-: |')
  for (const r of answers) {
    const d = r.detail ?? {}
    const ours = d.strict && d.strict !== d.ours ? `${d.ours}～${d.strict}` : d.ours
    const article = d.article ?? '—'
    w(
      `| ${r.sub} | ${r.summary.split('：')[0]} | ${r.cube} | ${ours} | ${article} | ${r.status === 'pass' ? '✅' : '❌'} |`,
    )
  }
  w()
}

w('## 每件裝備的失敗明細')
w()
for (const part of parts) {
  const fails = records.filter((r) => r.part === part && r.status === 'fail')
  const c = count(records.filter((r) => r.part === part))
  w(`### ${part}（通過 ${c.pass}／失敗 ${c.fail}）`)
  w()
  if (!fails.length) {
    w('全部通過。')
    w()
    continue
  }
  for (const r of fails) {
    w(`- **${r.cube}・${TIER[r.tier]}・${r.check}**：${r.summary}`)
    if (r.check === 'A 詞池佔比' && r.detail) {
      const rows = r.detail.rows.filter((x) => Math.abs(x.diff) > meta.poolTolerance).slice(0, 6)
      for (const x of rows)
        w(
          `  - ${x.key}：官方 ${pct(x.official)}、app ${pct(x.app)}（${x.diff > 0 ? '+' : ''}${(x.diff * 100).toFixed(2)}pt${x.onlyIn ? `，只在${x.onlyIn === 'app' ? ' app' : '官方'}` : ''}）`,
        )
    }
  }
  w()
}

const file = path.join(dir, 'report.md')
fs.writeFileSync(file, out.join('\n'))
console.log(
  `→ ${path.relative(process.cwd(), file)}（${records.length} 項：過 ${total.pass}、不過 ${total.fail}、略過 ${total.skip}）`,
)
