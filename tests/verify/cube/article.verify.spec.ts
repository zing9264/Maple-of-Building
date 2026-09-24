// 答案卷：巴哈「分享閃炫方塊&紅閃(氣息鎖+恢復方塊)的一些計算」那篇的期望顆數。
//   https://forum.gamer.com.tw/C.php?bsn=7650&snA=1035803
//
// 那篇是社群公認的算法，數字跟台服官方機率算出來的一致，所以拿來當我們的標準答案：
// 同樣的部位、同樣的目標，我們算出來的期望顆數要跟它一樣。
//
// 文章的目標寫法是「總和門檻」：頂＝13+13+13、次頂＝13+13+10、次次頂＝33%
// （13+10+10 或 13+13+7 全屬都算），所以這裡用 successSum，不是逐條比。
//
// 文章自己列的前提（照抄）：
//   傳說主屬 13%、罕見主屬 10%、傳說全屬 10%、罕見全屬 7%
//   帽子 −2 秒 CD 抓 4.65%（官方沒寫哪個是 −1／−2，機率低的當 −2）
//   「無視防禦／BOSS／掉落率最多三排」那條排他規則不加（遊戲裡看得到四條無視防禦）
import { afterAll, describe, expect, it } from 'vitest'
import {
  cubeById,
  cubeSetup,
  successChance,
  successSum,
  targetFor,
  type CubeSetup,
} from '@/app/core/cube'
import { flush, record } from './record'

const LEVEL = 200

interface Case {
  /** 文章的表格名稱 */
  table: string
  part: string
  name: string
  /** 這一格的目標 */
  target: string
  /** 一條詞值多少（不相干的回 0） */
  value: (text: string) => number
  min: number
  /** 「雙排13%主屬」這種指定幾條詞的目標；沒有就當總和門檻 */
  lines?: string[]
  /**
   * 目標混到兩個階級（次頂 13+13+10、次次頂 33% 可以用罕見或全屬湊）時，
   * 文章沒寫清楚「全屬算幾分」—— 它的數字一律落在「只算 INT%」與「INT%＋全屬%」之間。
   * 純階級的格子（雙排 13、頂 39）兩種算法一樣，都跟文章完全吻合，所以池子是對的；
   * 只有這幾格的目標定義有歧義。這種格子不比單一數字，改成夾擠：
   * 我們（算全屬）≦ 文章 ≦ 我們（不算全屬）。超出這個範圍才是我們算錯。
   */
  mixed?: boolean
  /** 紅閃鎖住的那一條值多少 */
  locked: number
  hexa: number
  restore: number
}

/** 主屬 = INT（法師）；全屬也算主屬，傳說 10%、罕見 7% */
const mainStat = (text: string): number => {
  const m = text.match(/^(?:INT|全屬性) \+(\d+)%$/)
  return m ? Number(m[1]) : 0
}
const maxHp = (text: string): number => {
  const m = text.match(/^最大HP \+(\d+)%$/)
  return m ? Number(m[1]) : 0
}
const cooldown = (text: string): number => {
  const m = text.match(/^所有技能冷卻時間 -(\d+)秒$/)
  return m ? Number(m[1]) : 0
}
const critDamage = (text: string): number => {
  const m = text.match(/^爆擊傷害 \+(\d+)%$/)
  return m ? Number(m[1]) : 0
}
const boss = (text: string): number => {
  const m = text.match(/^攻擊BOSS怪物時傷害增加 \+(\d+)%$/)
  return m ? Number(m[1]) : 0
}
const attack = (text: string): number => {
  const m = text.match(/^物理攻擊力 \+(\d+)%$/)
  return m ? Number(m[1]) : 0
}

const CASES: Case[] = [
  // 帽子（主屬）：雙排 13%＝26、頂 39、次頂 36、次次頂 33
  {
    table: '帽子(主屬)',
    part: '帽子',
    name: '永恆法師帽',
    target: '雙排13%主屬',
    lines: ['INT +13%', 'INT +13%'],
    value: mainStat,
    min: 26,
    locked: 13,
    hexa: 47,
    restore: 9,
  },
  {
    table: '帽子(主屬)',
    part: '帽子',
    name: '永恆法師帽',
    target: '頂 39%',
    value: mainStat,
    min: 39,
    locked: 13,
    hexa: 1177,
    restore: 578,
  },
  {
    table: '帽子(主屬)',
    part: '帽子',
    name: '永恆法師帽',
    target: '次頂 36%',
    mixed: true,
    value: mainStat,
    min: 36,
    locked: 13,
    hexa: 145,
    restore: 93,
  },
  {
    table: '帽子(主屬)',
    part: '帽子',
    name: '永恆法師帽',
    target: '次次頂 33%',
    mixed: true,
    value: mainStat,
    min: 33,
    locked: 13,
    hexa: 45,
    restore: 46,
  },
  // 帽子（HP）
  {
    table: '帽子(HP)',
    part: '帽子',
    name: '永恆法師帽',
    target: '雙排13%HP',
    lines: ['最大HP +13%', '最大HP +13%'],
    value: maxHp,
    min: 26,
    locked: 13,
    hexa: 47,
    restore: 9,
  },
  {
    table: '帽子(HP)',
    part: '帽子',
    name: '永恆法師帽',
    target: '頂 39%',
    value: maxHp,
    min: 39,
    locked: 13,
    hexa: 1177,
    restore: 578,
  },
  // 帽子（CD）：−2 秒兩條＝4、−6CD＝6、−5＝5、−4＝4
  {
    table: '帽子(CD)',
    part: '帽子',
    name: '永恆法師帽',
    target: '雙排-2秒CD',
    lines: ['所有技能冷卻時間 -2秒', '所有技能冷卻時間 -2秒'],
    value: cooldown,
    min: 4,
    locked: 2,
    hexa: 181,
    restore: 18,
  },
  {
    table: '帽子(CD)',
    part: '帽子',
    name: '永恆法師帽',
    target: '-6CD',
    value: cooldown,
    min: 6,
    locked: 2,
    hexa: 9148,
    restore: 2311,
  },
  {
    table: '帽子(CD)',
    part: '帽子',
    name: '永恆法師帽',
    target: '-5CD',
    value: cooldown,
    min: 5,
    locked: 2,
    hexa: 1717,
    restore: 578,
  },
  {
    table: '帽子(CD)',
    part: '帽子',
    name: '永恆法師帽',
    target: '-4CD',
    value: cooldown,
    min: 4,
    locked: 2,
    hexa: 161,
    restore: 18,
  },
  // 手套（爆傷）：三排 24%、兩排 16%
  {
    table: '手套(爆傷)',
    part: '手套',
    name: '永恆法師手套',
    target: '三排爆傷',
    lines: ['爆擊傷害 +8%', '爆擊傷害 +8%', '爆擊傷害 +8%'],
    value: critDamage,
    min: 24,
    locked: 8,
    hexa: 1099,
    restore: 551,
  },
  {
    table: '手套(爆傷)',
    part: '手套',
    name: '永恆法師手套',
    target: '兩排爆傷',
    lines: ['爆擊傷害 +8%', '爆擊傷害 +8%'],
    value: critDamage,
    min: 16,
    locked: 8,
    hexa: 45,
    restore: 9,
  },
  // 武器（BOSS 傷害）：雙排 40＝80、120、115、110
  {
    table: '武器',
    part: '長劍',
    name: '永恆騎士劍',
    target: '雙排40%BOSS',
    lines: ['攻擊BOSS怪物時傷害增加 +40%', '攻擊BOSS怪物時傷害增加 +40%'],
    value: boss,
    min: 80,
    locked: 40,
    hexa: 204,
    restore: 19,
  },
  {
    table: '武器',
    part: '長劍',
    name: '永恆騎士劍',
    target: '120%B傷',
    value: boss,
    min: 120,
    locked: 40,
    hexa: 10784,
    restore: 2531,
  },
  {
    table: '武器',
    part: '長劍',
    name: '永恆騎士劍',
    target: '115%B傷',
    value: boss,
    min: 115,
    locked: 40,
    hexa: 1604,
    restore: 506,
  },
  {
    table: '武器',
    part: '長劍',
    name: '永恆騎士劍',
    target: '110%B傷',
    value: boss,
    min: 110,
    locked: 40,
    hexa: 414,
    restore: 170,
  },
  // 徽章（物攻%）：雙排 13＝26、39、36、33
  {
    table: '徽章',
    part: '徽章',
    name: '阿爾特羅徽章',
    target: '雙排13%物攻',
    lines: ['物理攻擊力 +13%', '物理攻擊力 +13%'],
    value: attack,
    min: 26,
    locked: 13,
    hexa: 154,
    restore: 16,
  },
  {
    table: '徽章',
    part: '徽章',
    name: '阿爾特羅徽章',
    target: '39%物攻',
    value: attack,
    min: 39,
    locked: 13,
    hexa: 7050,
    restore: 1901,
  },
  {
    table: '徽章',
    part: '徽章',
    name: '阿爾特羅徽章',
    target: '36%物攻',
    value: attack,
    min: 36,
    locked: 13,
    hexa: 776,
    restore: 295,
  },
  {
    table: '徽章',
    part: '徽章',
    name: '阿爾特羅徽章',
    target: '33%物攻',
    value: attack,
    min: 33,
    locked: 13,
    hexa: 298,
    restore: 295,
  },
  // 飾品（主屬）
  {
    table: '飾品(主屬)',
    part: '戒指',
    name: '永恆戒指',
    target: '雙排13%主屬',
    lines: ['INT +13%', 'INT +13%'],
    value: mainStat,
    min: 26,
    locked: 13,
    hexa: 44,
    restore: 9,
  },
  {
    table: '飾品(主屬)',
    part: '戒指',
    name: '永恆戒指',
    target: '頂 39%',
    value: mainStat,
    min: 39,
    locked: 13,
    hexa: 1054,
    restore: 525,
  },
  {
    table: '飾品(主屬)',
    part: '戒指',
    name: '永恆戒指',
    target: '次頂 36%',
    mixed: true,
    value: mainStat,
    min: 36,
    locked: 13,
    hexa: 123,
    restore: 79,
  },
  {
    table: '飾品(主屬)',
    part: '戒指',
    name: '永恆戒指',
    target: '次次頂 33%',
    mixed: true,
    value: mainStat,
    min: 33,
    locked: 13,
    hexa: 36,
    restore: 38,
  },
  // 鞋子（主屬）
  {
    table: '鞋子(主屬)',
    part: '鞋子',
    name: '永恆法師鞋',
    target: '雙排13%主屬',
    lines: ['INT +13%', 'INT +13%'],
    value: mainStat,
    min: 26,
    locked: 13,
    hexa: 37,
    restore: 8,
  },
  {
    table: '鞋子(主屬)',
    part: '鞋子',
    name: '永恆法師鞋',
    target: '頂 39%',
    value: mainStat,
    min: 39,
    locked: 13,
    hexa: 813,
    restore: 451,
  },
  {
    table: '鞋子(主屬)',
    part: '鞋子',
    name: '永恆法師鞋',
    target: '次頂 36%',
    mixed: true,
    value: mainStat,
    min: 36,
    locked: 13,
    hexa: 109,
    restore: 78,
  },
  {
    table: '鞋子(主屬)',
    part: '鞋子',
    name: '永恆法師鞋',
    target: '次次頂 33%',
    mixed: true,
    value: mainStat,
    min: 33,
    locked: 13,
    hexa: 36,
    restore: 40,
  },
]

/** 期望顆數：1 / 單次成功機率，照文章四捨五入成整數 */
const cubes = (p: number) => (p > 0 ? Math.round(1 / p) : Infinity)
/** 容差：±2%，至少 1 顆（文章的表格本身也是整數） */
const near = (ours: number, article: number) =>
  Math.abs(ours - article) <= Math.max(1, article * 0.02)
/** 混階格子：文章要落在「算全屬（好洗、顆數少）」與「不算全屬（難洗、顆數多）」之間 */
const brackets = (loose: number, strict: number, article: number) =>
  article >= loose - Math.max(1, loose * 0.02) && article <= strict + Math.max(1, strict * 0.02)
/** 混階格子的嚴格算法：全屬不算分 */
const strictValue = (value: Case['value']) => (text: string) =>
  text.startsWith('全屬性') ? 0 : value(text)

const setupOf = (cube: 'hexa' | 'restore', c: Case): CubeSetup =>
  cubeSetup(cubeById(cube), { part: c.part, name: c.name, level: LEVEL }, 'legendary')!

describe('答案卷：巴哈那篇的期望顆數', () => {
  for (const c of CASES) {
    it(`${c.table} ${c.target} 閃炫 ${c.hexa} 顆`, () => {
      const setup = setupOf('hexa', c)
      // 閃炫：6 條挑 3
      const p = c.lines
        ? successChance(
            setup.positions,
            c.lines.map((t) => targetFor(t, setup)),
          )
        : successSum(setup.positions, { value: c.value, min: c.min, keep: 3 })
      const ours = cubes(p)
      // 混階格子：另外算一份「全屬不算分」的，文章要夾在兩者之間
      const strict = c.mixed
        ? cubes(successSum(setup.positions, { value: strictValue(c.value), min: c.min, keep: 3 }))
        : ours
      const ok = c.mixed ? brackets(ours, strict, c.hexa) : near(ours, c.hexa)
      record({
        part: c.part,
        sub: c.table,
        cube: '閃炫方塊',
        tier: 'legendary',
        check: '答案卷 期望顆數',
        status: ok ? 'pass' : 'fail',
        summary: c.mixed
          ? `${c.target}：我們 ${ours}～${strict} 顆（算／不算全屬）／文章 ${c.hexa} 顆`
          : `${c.target}：我們 ${ours} 顆（${(p * 100).toFixed(4)}%）／文章 ${c.hexa} 顆`,
        detail: { ours, strict, article: c.hexa, p },
      })
      expect(ok, `我們 ${ours}～${strict}／文章 ${c.hexa}`).toBe(true)
    })

    it(`${c.table} ${c.target} 紅閃（鎖第三排） ${c.restore} 顆`, () => {
      const setup = setupOf('restore', c)
      // 紅閃：第三排已經洗好並鎖住，只重骰第一、二排
      const p = c.lines
        ? // 第三排已經洗好並鎖住，剩下的條件少一條
          successChance(
            setup.positions.slice(0, 2),
            c.lines.slice(1).map((t) => targetFor(t, setup)),
          )
        : successSum(setup.positions.slice(0, 2), {
            value: c.value,
            min: c.min,
            keep: 2,
            base: c.locked,
          })
      const ours = cubes(p)
      const strict = c.mixed
        ? cubes(
            successSum(setup.positions.slice(0, 2), {
              value: strictValue(c.value),
              min: c.min,
              keep: 2,
              base: c.locked,
            }),
          )
        : ours
      const ok = c.mixed ? brackets(ours, strict, c.restore) : near(ours, c.restore)
      record({
        part: c.part,
        sub: c.table,
        cube: '恢復方塊',
        tier: 'legendary',
        check: '答案卷 期望顆數',
        status: ok ? 'pass' : 'fail',
        summary: c.mixed
          ? `${c.target}：我們 ${ours}～${strict} 顆（算／不算全屬）／文章 ${c.restore} 顆`
          : `${c.target}：我們 ${ours} 顆（${(p * 100).toFixed(4)}%）／文章 ${c.restore} 顆`,
        detail: { ours, strict, article: c.restore, p },
      })
      expect(ok, `我們 ${ours}～${strict}／文章 ${c.restore}`).toBe(true)
    })
  }
})

afterAll(() => {
  flush(
    {
      articleRanAt: new Date().toISOString(),
      article: {
        title: '分享閃炫方塊&紅閃(氣息鎖+恢復方塊)的一些計算',
        url: 'https://forum.gamer.com.tw/C.php?bsn=7650&snA=1035803',
      },
      articleLevel: LEVEL,
      articleCases: CASES.length,
    },
    'article',
  )
})
