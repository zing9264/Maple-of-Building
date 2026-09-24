// 方塊機率驗證：每個部位（每件裝備）逐一對台服官方公告。
//
//   npm run verify:cube
//
// 每個部位 × 每顆 app 有的方塊 × 每個階級，檢查四件事：
//   A. 詞池佔比  —— 同階池裡每種詞條的佔比，跟官方差不超過 0.05 個百分點
//   B. 逐排同階率 —— 每一排是同階的機率，跟官方一樣
//   C. 抽樣器    —— rollLines 抽 4 萬次，跟 app 自己的理論機率做卡方（p < 0.001 才算壞）
//   D. 成功機率  —— successChance 的精確解，跟蒙地卡羅比（4.5 個標準差內）
// A、B 驗「資料對不對」，C、D 驗「程式有沒有照資料算」。
//
// 這一組故意不放在 npm test 裡：它驗的是外部資料，app 的資料源沒換之前預期會失敗。
// 每一項（過或不過）都記進 reports/cube-verification/<日期>/records.json。

import { afterAll, describe, expect, it } from 'vitest'
import { CUBES, cubeSetup, pool, rollLines, successChance, type CubeDef } from '@/app/core/cube'
import { subcategoryOf } from '@/building/data/partSubcategory'
import { hasPotential, potentialLines, type PotentialRank } from '@/building/data/potentials'
import {
  OFFICIAL_CUBE,
  OFFICIAL_META,
  officialLineRank,
  officialParts,
  officialPool,
  officialTierUp,
  optionKey,
  type AppCubeId,
} from './official'
import { flush, record } from './record'

const LEVEL = 200
const POOL_TOL = 0.0005
const TIERS: PotentialRank[] = ['rare', 'epic', 'unique', 'legendary']
const SAMPLES = 40000

/** 每件裝備：顯示名、subcategory、app 用的部位與道具名（subcategoryOf 要認得出來） */
const PARTS: Array<{ label: string; sub: string; part: string; name: string }> = [
  { label: '武器', sub: 'primary-weapon', part: '長杖', name: '測試長杖' },
  { label: '命運武器', sub: 'destiny-weapon', part: '長杖', name: '命運長杖' },
  { label: '輔助武器', sub: 'secondary-weapon', part: '靈符', name: '測試靈符' },
  {
    label: '力量之盾／靈魂戒指',
    sub: 'secondary-weapon-other',
    part: '力量之盾',
    name: '力量之盾',
  },
  { label: '徽章（能源）', sub: 'emblem', part: '徽章', name: '測試徽章' },
  { label: '帽子', sub: 'hat', part: '帽子', name: '測試帽子' },
  { label: '上衣', sub: 'top', part: '上衣', name: '測試上衣' },
  { label: '下衣', sub: 'bottom', part: '褲/裙', name: '測試下衣' },
  { label: '套服', sub: 'overall', part: '套服', name: '測試套服' },
  { label: '手套', sub: 'gloves', part: '手套', name: '測試手套' },
  { label: '鞋子', sub: 'shoes', part: '鞋子', name: '測試鞋子' },
  { label: '披風', sub: 'cape', part: '披風', name: '測試披風' },
  { label: '腰帶', sub: 'belt', part: '腰帶', name: '測試腰帶' },
  { label: '肩膀', sub: 'shoulder', part: '肩膀裝飾', name: '測試肩膀' },
  { label: '機器心臟', sub: 'heart', part: '機器心臟', name: '測試心臟' },
  { label: '胸章', sub: 'badge', part: '胸章', name: '測試胸章' },
  { label: '墜飾', sub: 'pendant', part: '墜飾', name: '測試墜飾' },
  { label: '戒指', sub: 'ring', part: '戒指', name: '測試戒指' },
  { label: '耳環', sub: 'earrings', part: '耳環', name: '測試耳環' },
  { label: '臉飾', sub: 'face', part: '臉飾', name: '測試臉飾' },
  { label: '眼飾', sub: 'eye', part: '眼飾', name: '測試眼飾' },
]

// ── 小工具 ──

/** 固定種子（mulberry32），每次跑結果一樣，紀錄才能比對 */
function rng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
/** 字串 → 種子（FNV-1a）。用部位＋方塊＋用途組出來，每一項各自獨立 */
function seedOf(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return h >>> 0
}
/** 卡方臨界值（Wilson–Hilferty 近似），alpha = 0.001 */
const chiCritical = (df: number) => {
  const a = 2 / (9 * df)
  return df * (1 - a + 3.0902 * Math.sqrt(a)) ** 3
}
const pctText = (p: number) => `${(p * 100).toFixed(2)}%`

/** app 的同階池，詞條字 → 詞條 key（跟官方同一套名字） */
function appPool(cube: CubeDef, sub: string, tier: PotentialRank, slot: 'main' | 'additional') {
  const p = pool(cube.id, sub, LEVEL, tier, slot)
  if (!p) return null
  // 未過濾：排除清單不分階級，過濾過的表會對不到低一階真的抽得到的詞
  const nameOf = new Map(potentialLines(sub, LEVEL, tier, slot, true).map((l) => [l.text, l.name]))
  const out = new Map<string, number>()
  for (const line of p.lines) {
    const key = optionKey(nameOf.get(line.text) ?? line.text)
    out.set(key, (out.get(key) ?? 0) + line.p)
  }
  return { byKey: out, unmatched: [...p.missing, ...p.extra] }
}

const setupFor = (cube: CubeDef, p: (typeof PARTS)[number], tier: PotentialRank) =>
  cubeSetup(cube, { part: p.part, name: p.name, level: LEVEL }, tier)

// ── 覆蓋率：官方表上的每個部位都要在上面的清單裡 ──

describe('覆蓋率', () => {
  it('官方公告裡的每個部位都有測到', () => {
    const ours = new Set(PARTS.map((p) => p.sub))
    const missing = officialParts().filter((s) => !ours.has(s))
    record({
      part: '（全部）',
      sub: '*',
      cube: '*',
      tier: '*',
      check: '覆蓋率',
      status: missing.length ? 'fail' : 'pass',
      summary: missing.length
        ? `沒測到：${missing.join('、')}`
        : `官方 ${ours.size} 個部位全數涵蓋`,
    })
    expect(missing).toEqual([])
  })

  it.each(PARTS)('$label：測試用的部位名認得出來', (p) => {
    const got = subcategoryOf(p.part, p.name)
    record({
      part: p.label,
      sub: p.sub,
      cube: '*',
      tier: '*',
      check: '部位辨識',
      status: got === p.sub ? 'pass' : 'fail',
      summary: `「${p.part}」「${p.name}」→ ${got ?? 'null'}（應為 ${p.sub}）`,
    })
    expect(got).toBe(p.sub)
  })
})

// ── 每件裝備 ──

for (const p of PARTS) {
  describe(`${p.label}（${p.sub}）`, () => {
    for (const cube of CUBES) {
      if (!hasPotential(p.sub, cube.slot)) continue
      const id = cube.id as AppCubeId
      const base = { part: p.label, sub: p.sub, cube: cube.name }

      for (const tier of TIERS) {
        it(`${cube.name}・${tier}：A 詞池佔比對官方`, () => {
          const off = officialPool(id, p.sub, tier)
          if (!off) {
            record({
              ...base,
              tier,
              check: 'A 詞池佔比',
              status: 'skip',
              summary: '官方沒有列這個部位／階級',
            })
            return
          }
          const app = appPool(cube, p.sub, tier, cube.slot)
          if (!app) {
            record({
              ...base,
              tier,
              check: 'A 詞池佔比',
              status: 'fail',
              summary: 'app 算不出這個部位的詞池',
            })
            expect.fail('app 算不出這個部位的詞池')
          }
          const keys = [...new Set([...off.keys(), ...app.byKey.keys()])]
          const rows = keys
            .map((key) => {
              const o = off.get(key) ?? 0
              const a = app.byKey.get(key) ?? 0
              return {
                key,
                official: o,
                app: a,
                diff: a - o,
                onlyIn: !off.has(key) ? 'app' : !app.byKey.has(key) ? 'official' : null,
              }
            })
            .sort((x, y) => Math.abs(y.diff) - Math.abs(x.diff))
          const bad = rows.filter((r) => Math.abs(r.diff) > POOL_TOL)
          const tvd = rows.reduce((s, r) => s + Math.abs(r.diff), 0) / 2
          record({
            ...base,
            tier,
            check: 'A 詞池佔比',
            status: bad.length ? 'fail' : 'pass',
            summary: bad.length
              ? `${bad.length} 種詞差超過 0.05pt，總變異距離 ${pctText(tvd)}；最大：${bad[0].key} 官方 ${pctText(bad[0].official)}／app ${pctText(bad[0].app)}`
              : `全部 ${rows.length} 種詞吻合（總變異距離 ${pctText(tvd)}）`,
            detail: { tvd, rows, unmatched: app.unmatched },
          })
          expect(
            bad.map((r) => `${r.key} 官方 ${pctText(r.official)} app ${pctText(r.app)}`),
          ).toEqual([])
        })

        it(`${cube.name}・${tier}：B 逐排同階率對官方`, () => {
          const off = officialLineRank(id, tier)
          const setup = setupFor(cube, p, tier)
          if (!off) {
            record({
              ...base,
              tier,
              check: 'B 逐排同階率',
              status: 'skip',
              summary: '官方沒有這一階的逐排規則',
            })
            return
          }
          if (!setup) {
            record({
              ...base,
              tier,
              check: 'B 逐排同階率',
              status: 'fail',
              summary: 'app 建不出這顆方塊（cubeSetup 回 null）',
            })
            expect.fail('cubeSetup 回 null')
          }
          const app = setup.positions.map((pos) => pos.sameTier)
          const bad = app.some((v, i) => Math.abs(v - off[i % off.length]) > 0.001)
          record({
            ...base,
            tier,
            check: 'B 逐排同階率',
            status: bad ? 'fail' : 'pass',
            summary: `官方 ${off.map(pctText).join('／')}；app ${app.map(pctText).join('／')}`,
            detail: { official: off, app },
          })
          expect(app.map((v) => +v.toFixed(3))).toEqual(
            app.map((_, i) => +off[i % off.length].toFixed(3)),
          )
        })
      }

      // C、D 只做傳說（最常洗、樣本意義最大）；結合方塊一次只洗一排，D 不適用
      const tier: PotentialRank = 'legendary'
      it(`${cube.name}・${tier}：C 抽樣器卡方`, () => {
        const setup = setupFor(cube, p, tier)
        if (!setup) {
          record({
            ...base,
            tier,
            check: 'C 抽樣器',
            status: 'fail',
            summary: 'app 建不出這顆方塊',
          })
          expect.fail('cubeSetup 回 null')
        }
        /** 抽 n 次，逐排做卡方 */
        const chiRows = (n: number, seed: number) => {
          const random = rng(seed)
          const counts = setup.positions.map(() => new Map<string, number>())
          for (let k = 0; k < n; k++)
            rollLines(setup.positions, random).forEach((l, i) =>
              counts[i].set(l.text, (counts[i].get(l.text) ?? 0) + 1),
            )
          return setup.positions.map((pos, i) => {
            const exp = new Map<string, number>()
            for (const l of pos.same.lines)
              exp.set(l.text, (exp.get(l.text) ?? 0) + pos.sameTier * l.p)
            for (const l of pos.lower?.lines ?? [])
              exp.set(l.text, (exp.get(l.text) ?? 0) + (1 - pos.sameTier) * l.p)
            let chi = 0
            let df = -1
            const small = { o: 0, e: 0 }
            for (const [text, q] of exp) {
              const e = q * n
              const o = counts[i].get(text) ?? 0
              if (e < 5) {
                small.o += o
                small.e += e
              } else {
                chi += (o - e) ** 2 / e
                df++
              }
            }
            if (small.e >= 5) {
              chi += (small.o - small.e) ** 2 / small.e
              df++
            }
            const stray = [...counts[i].keys()].filter((t) => !exp.has(t))
            const critical = +chiCritical(Math.max(df, 1)).toFixed(1)
            return {
              row: i + 1,
              chi: +chi.toFixed(1),
              df,
              critical,
              stray,
              over: chi > critical || stray.length > 0,
            }
          })
        }
        // 兩階段：一次跑幾百排檢定，α=0.001 下偶爾會有一排剛好超標。
        // 第一次超標就換種子、4 倍樣本重測，兩次都超標才算壞；兩次都記下來。
        const key = `${p.sub}|${cube.id}|C`
        const first = chiRows(SAMPLES, seedOf(key))
        const retest = first.some((r) => r.over)
          ? chiRows(SAMPLES * 4, seedOf(key + '|retest'))
          : null
        const rows = first
        const bad = (retest ?? first).filter((r) => r.over)
        const fmt = (rs: typeof first) =>
          rs.map((r) => `第${r.row}排 χ²=${r.chi}/${r.critical}`).join('；')
        record({
          ...base,
          tier,
          check: 'C 抽樣器',
          status: bad.length ? 'fail' : 'pass',
          summary: retest
            ? `初測 ${fmt(first)} → 重測（${SAMPLES * 4} 次）${fmt(retest)}`
            : fmt(rows),
          detail: { samples: SAMPLES, rows, retest },
        })
        expect(bad).toEqual([])
      })

      if (cube.single) continue
      it(`${cube.name}・${tier}：D 成功機率對蒙地卡羅`, () => {
        const setup = setupFor(cube, p, tier)
        if (!setup) {
          record({
            ...base,
            tier,
            check: 'D 成功機率',
            status: 'fail',
            summary: 'app 建不出這顆方塊',
          })
          expect.fail('cubeSetup 回 null')
        }
        // 目標：同階池裡最常見的那條要兩條（固定、可重現）
        const top = [...setup.positions[0].same.lines].sort((a, b) => b.p - a.p)[0].text
        const targets = [[top], [top]]
        const exact = successChance(setup.positions, targets)
        const random = rng(seedOf(`${p.sub}|${cube.id}|D`))
        let hit = 0
        for (let n = 0; n < SAMPLES; n++) {
          const got = rollLines(setup.positions, random).filter((l) => l.text === top).length
          if (got >= 2) hit++
        }
        const mc = hit / SAMPLES
        const sigma = Math.sqrt((exact * (1 - exact)) / SAMPLES) || 1 / SAMPLES
        const z = (mc - exact) / sigma
        const ok = Math.abs(z) <= 4.5
        record({
          ...base,
          tier,
          check: 'D 成功機率',
          status: ok ? 'pass' : 'fail',
          summary: `目標「${top}」×2：精確 ${pctText(exact)}、模擬 ${pctText(mc)}（z=${z.toFixed(2)}）`,
          detail: { target: top, exact, mc, z, samples: SAMPLES },
        })
        expect(Math.abs(z)).toBeLessThanOrEqual(4.5)
      })
    }
  })
}

afterAll(() => {
  const tierUp = Object.fromEntries(
    (Object.keys(OFFICIAL_CUBE) as AppCubeId[]).map((id) => [id, officialTierUp(id)]),
  )
  flush(
    {
      ranAt: new Date().toISOString(),
      level: LEVEL,
      poolTolerance: POOL_TOL,
      samples: SAMPLES,
      official: OFFICIAL_META,
      officialTierUp: tierUp,
      appCubes: CUBES.map((c) => ({ id: c.id, name: c.name, slot: c.slot })),
    },
    'parts',
  )
})
