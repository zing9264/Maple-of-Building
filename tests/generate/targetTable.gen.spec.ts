// 產生「潛能目標速查表」：每個部位、每一階、每一個門檻，最省的洗法要花多少。
//
//   npm run build:targets
//
// 為什麼先做成一張表：每個部位大家要的詞就那幾條，玩家不用每次自己挑詞、也不用等它算。
// 強化台是拿裝備的分數去表裡找「它達到的那一檔」，直接用那一檔的耗量。
//
// 表裡的數字是期望值（1／機率），跟巴哈那篇的算法一致（見 tests/verify/cube/article.verify.spec.ts）。
// 價格用程式預設（閃炫 54／恢復 50／結合 120 台幣），玩家改價之後畫面上的數字會跟著變，
// 這張表只是基準。
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { EQUIP_TYPES, hasPotential } from '@/building/data/potentials'
import type { PotentialRank, PotentialSlot } from '@/building/data/potentials'
import { CUBES, cubeSetup } from '@/app/core/cube'
import {
  cheapestWithin,
  goalScores,
  nameOfThreshold,
  scoreCostPlans,
  thresholds,
} from '@/app/core/targets'
import { DEFAULT_CUBE_TWD } from '@/app/stores/prices'

const LEVEL = 200
/** 法師（INT／魔攻）。其他職業只是換字，機率一樣 */
const CTX = { mainWord: 'INT', attackWord: '魔法攻擊力' }
const price = (id: string) => DEFAULT_CUBE_TWD[id as keyof typeof DEFAULT_CUBE_TWD] ?? null
/** 一個部位列幾檔（由高到低，夠涵蓋大家會停手的地方） */
const KEEP = 8

/**
 * 主潛能與附加潛能各自要列哪幾階。
 * 附加多列一個「稀有」—— 大家的附加基本盤就停在那一階（武器 7%+4%、防具 5%+3%）。
 * 附加沒有鎖詞這回事（珍貴附加直接蓋掉、恢復附加只能還原），所以它的路線只有
 * 「一直洗到中」一條，scoreCostPlans 自己會因為沒有可鎖的方塊而只留那一條。
 */
const SLOTS: ReadonlyArray<{ slot: PotentialSlot; label: string; ranks: PotentialRank[] }> = [
  { slot: 'main', label: '主潛能', ranks: ['unique', 'legendary'] },
  { slot: 'additional', label: '附加潛能', ranks: ['epic', 'unique', 'legendary'] },
]

/** 這個 subcategory 拿哪一件當代表（名字要對得上 potentials 的部位辨識） */
const SAMPLE: Record<string, { part: string; name: string }> = {
  'primary-weapon': { part: '長杖', name: '永恆法杖' },
  'destiny-weapon': { part: '長杖', name: '命運法杖' },
  'secondary-weapon': { part: '副手', name: '永恆副手' },
  'secondary-weapon-other': { part: '副手', name: '阿斯特拉如意寶珠' },
  emblem: { part: '徽章', name: '阿爾特羅徽章' },
  hat: { part: '帽子', name: '永恆法師帽' },
  overall: { part: '套服', name: '永恆法師套服' },
  top: { part: '上衣', name: '永恆法師上衣' },
  bottom: { part: '下衣', name: '永恆法師下衣' },
  shoes: { part: '鞋子', name: '永恆法師鞋' },
  gloves: { part: '手套', name: '永恆法師手套' },
  cape: { part: '披風', name: '永恆披風' },
  shoulder: { part: '肩飾', name: '永恆肩飾' },
  belt: { part: '腰帶', name: '永恆腰帶' },
  ring: { part: '戒指', name: '永恆戒指' },
  pendant: { part: '墜飾', name: '永恆墜飾' },
  earrings: { part: '耳環', name: '永恆耳環' },
  face: { part: '臉飾', name: '永恆臉飾' },
  eye: { part: '眼飾', name: '永恆眼飾' },
  badge: { part: '徽章', name: '阿爾特羅徽章' },
  heart: { part: '心臟', name: '光輝的心臟' },
}

interface Row {
  sub: string
  partName: string
  slot: PotentialSlot
  slotLabel: string
  rank: PotentialRank
  min: number
  name: string | null
  label: string
  byCube: string
  essence: number
  weeks: number
  twd: number | null
  /** 一個月（4 次鎖）之內做得完的最省洗法 —— 最省的那條常常要卡幾十週 */
  fast: { label: string; byCube: string; twd: number | null } | null
}

const rows: Row[] = []
const skipped: string[] = []

it('每個部位、每一階都算得出一張表', () => {
  for (const type of EQUIP_TYPES) {
    const sample = SAMPLE[type.subcategory]
    if (!sample || !hasPotential(type.subcategory, 'main')) {
      skipped.push(`${type.subcategory}（${sample ? '沒有潛能' : '沒有代表裝備'}）`)
      continue
    }
    const item = { ...sample, level: LEVEL }
    for (const { slot, label, ranks } of SLOTS) {
      if (!hasPotential(type.subcategory, slot)) {
        skipped.push(`${type.subcategory}／${label}（這個部位沒有）`)
        continue
      }
      for (const rank of ranks) {
        // 拿這個孔位的任一顆「三排一起洗」的方塊來看池子（池子跟方塊種類無關的部分）
        const probe = CUBES.find((c) => c.slot === slot && !c.single)!
        const setup = cubeSetup(probe, item, rank)
        if (!setup) {
          skipped.push(`${type.subcategory}/${rank}（認不出部位）`)
          continue
        }
        const scores = goalScores(setup, CTX)
        if (!Object.keys(scores).length) {
          skipped.push(`${type.subcategory}/${rank}（沒有算分的詞）`)
          continue
        }
        // 前幾檔＋大家叫得出名字的那幾檔（雙排 26 常常掉出前八名，但玩家會停在那裡）
        const all = thresholds(scores)
        const list = [
          ...new Set([
            ...all.slice(0, KEEP),
            ...all.filter((m) => nameOfThreshold(m, scores, slot)),
          ]),
        ].sort((a, b) => b - a)
        for (const min of list) {
          const plans = scoreCostPlans(item, rank, slot, { min, scores }, price)
          const best = plans[0]
          if (!best) continue
          const fast = cheapestWithin(plans, 1)
          const breakdown = (plan: typeof best) =>
            plan.byCube
              .map((e) => `${e.cube.name.replace('方塊', '')} ${Math.ceil(e.mean)}`)
              .join('・')
          rows.push({
            sub: type.subcategory,
            partName: type.name,
            slot,
            slotLabel: label,
            rank,
            min,
            name: nameOfThreshold(min, scores, slot),
            label: best.label,
            byCube: breakdown(best),
            essence: best.essence,
            weeks: best.weeks,
            twd: best.twd,
            fast:
              fast && fast !== best
                ? { label: fast.label, byCube: breakdown(fast), twd: fast.twd }
                : null,
          })
        }
      }
    }
  }
  expect(rows.length).toBeGreaterThan(100)
  // 每一個有代表裝備的部位都要有列
  const covered = new Set(rows.map((r) => r.sub))
  for (const sub of Object.keys(SAMPLE)) expect(covered.has(sub), `${sub} 沒有列`).toBe(true)
})

afterAll(() => {
  const dir = path.resolve('reports/target-table', new Date().toLocaleDateString('sv-SE'))
  fs.mkdirSync(dir, { recursive: true })
  const RANK = { epic: '稀有', unique: '罕見', legendary: '傳說' } as Record<string, string>
  const out: string[] = []
  const w = (s = '') => out.push(s)
  w('# 潛能目標速查表')
  w()
  w(`- 產生時間：${new Date().toLocaleString('zh-TW', { hour12: false })}`)
  w(`- 裝備等級 ${LEVEL}；主屬 INT、攻擊力 魔法攻擊力（其他職業只是換字，機率一樣）`)
  w(
    `- 方塊單價：閃炫 ${DEFAULT_CUBE_TWD.hexa}／恢復 ${DEFAULT_CUBE_TWD.restore}／結合 ${DEFAULT_CUBE_TWD.combine} 台幣（程式預設，玩家可以改）`,
  )
  w('- 分數：主屬 13%＝13 分、全屬 10%＝10.5、爆傷 8%＝14、BOSS 40%＝13、無視 40%＝9')
  w('- **附加潛能**的數值比主潛能低（武器稀有 7%／4%、防具稀有 5%／3%），而且沒有鎖詞 ——')
  w('  珍貴附加直接蓋掉、恢復附加只能還原，所以它只有「一直洗到中」一條路線。')
  w('- 門檻是「**至少**幾分」，所以更強的組合也算在內。估值要的就是這個：一件 28 分的手套值多少，')
  w('  等於「花多少錢可以拿到不差於它的東西」，而不是「重現這三條字要多少錢」。')
  w('- 「最省的洗法」是比過所有路線之後最便宜的那一條；耗量是期望值（1／機率）')
  w('- 氣息：鎖一次 500，一週只有 2000（4 次）→ 週數是氣息卡出來的下限，不是錢')
  w('- 最省的那一條常常要卡幾十週（一直鎖第三排），所以另外列「一週內做得完的最省」')
  w()
  const subs = [...new Set(rows.map((r) => r.sub))]
  for (const sub of subs) {
    for (const { slot, label } of SLOTS) {
      const mine = rows.filter((r) => r.sub === sub && r.slot === slot)
      if (!mine.length) continue
      w(`## ${mine[0].partName}・${label}（${sub}）`)
      w()
      w(
        '| 階級 | 門檻 | 大家的叫法 | 最省的洗法 | 各方塊耗量 | 氣息 | 週 | 台幣 | 一週內做得完的最省 |',
      )
      w('| --- | ---: | --- | --- | --- | ---: | ---: | ---: | --- |')
      const money = (v: number | null) => (v === null ? '—' : `NT$${v.toLocaleString()}`)
      for (const r of mine)
        w(
          `| ${RANK[r.rank] ?? r.rank} | ${r.min} | ${r.name ?? ''} | ${r.label} | ${r.byCube} | ${r.essence.toLocaleString()} | ${r.weeks} | ${money(r.twd)} | ${r.fast ? `${r.fast.label}：${r.fast.byCube}（${money(r.fast.twd)}）` : '同上'} |`,
        )
      w()
    }
  }
  if (skipped.length) {
    w('## 沒進表的部位')
    w()
    for (const s of skipped) w(`- ${s}`)
    w()
  }
  const file = path.join(dir, 'table.md')
  fs.writeFileSync(file, out.join('\n') + '\n')
  fs.writeFileSync(path.join(dir, 'rows.json'), JSON.stringify(rows, null, 1) + '\n')
  console.log(`→ ${path.relative(process.cwd(), file)}（${rows.length} 列）`)
})
