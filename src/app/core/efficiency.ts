// 規格效率表：把不同的詞換算成同一把尺（玩家自己選的基準），讓玩家在有限的詞庫裡挑詞。純函式。
//
// 算法：拿「這一組 SET 全身」當基準，多加一點某個數值，看戰鬥力多多少，再除以「多 1 單位基準」
// 帶來的戰鬥力 —— 所以是**這隻角色、這套裝備**的換算，不是通用表。
// 每一項都用實際的戰鬥力公式算（含 floor），為了不被捨去吃掉，量的時候放大再除回來。
//
// 無視防禦不在戰鬥力公式裡，所以另外用「打 BOSS 的實際傷害倍率」算：
//   傷害倍率 = 1 − 防禦率 × (1 − 無視)，無視是乘法疊加：1 − (1−a)(1−b)。
// 戰鬥力對攻擊力％是線性的，所以「傷害多 x%」≈「戰鬥力多 x%」。

export interface Probe {
  /** 多加幾條潛能字串（照遊戲的寫法，例如「魔法攻擊力 +10%」） */
  lines?: string[]
  /** 多加的固定值 */
  main?: number
  sub?: number
  attack?: number
  /** 四屬固定值各加多少（全屬性固定值） */
  allFlat?: number
}

export interface EfficiencyInput {
  /** 這組 SET 加上 probe 之後的戰鬥力 */
  powerOf: (probe: Probe) => number | null
  /** 攻擊力的字（魔法攻擊力／物理攻擊力） */
  attackWord: string
  /** 主屬的字（INT、STR…） */
  mainWord: string
  /** 角色現在的無視防禦（0～1） */
  ignoreDefense: number
  /** BOSS 防禦率（3 = 300%） */
  bossDefense: number
}

export type BaseId = 'mainPct' | 'attPct' | 'mainFlat' | 'attFlat'

/** 可以換算的每一種數值；amount 是預設的「每多少」，玩家可以改 */
export interface StatDef {
  id: string
  name: (w: { A: string; M: string }) => string
  unit: '%' | ''
  amount: number
  /** 量的時候加多少（放大量，避免被 floor 吃掉）→ 戰鬥力差 / 這個數 = 每 1 單位 */
  probe: (n: number, w: { A: string; M: string }) => Probe | 'ignore'
  note?: string
}

export const STATS: readonly StatDef[] = [
  {
    id: 'mainPct',
    name: ({ M }) => `${M}`,
    unit: '%',
    amount: 13,
    probe: (n, { M }) => ({ lines: [`${M} +${n}%`] }),
  },
  {
    id: 'attPct',
    name: ({ A }) => A,
    unit: '%',
    amount: 13,
    probe: (n, { A }) => ({ lines: [`${A} +${n}%`] }),
  },
  {
    id: 'boss',
    name: () => 'BOSS 傷害',
    unit: '%',
    amount: 40,
    probe: (n) => ({ lines: [`攻擊BOSS怪物時傷害增加 +${n}%`] }),
  },
  {
    id: 'dmg',
    name: () => '傷害',
    unit: '%',
    amount: 12,
    probe: (n) => ({ lines: [`總傷害 +${n}%`] }),
  },
  {
    id: 'cdmg',
    name: () => '爆擊傷害',
    unit: '%',
    amount: 8,
    probe: (n) => ({ lines: [`爆擊傷害 +${n}%`] }),
  },
  {
    id: 'allPct',
    name: () => '全屬性',
    unit: '%',
    amount: 10,
    probe: (n) => ({ lines: [`全屬性 +${n}%`] }),
  },
  {
    id: 'lvMain',
    name: ({ M }) => `每 9 級 ${M}`,
    unit: '',
    amount: 2,
    probe: (n, { M }) => ({ lines: [`以角色等級為準每9級 ${M} +${n}`] }),
  },
  {
    id: 'ied',
    name: () => '無視防禦',
    unit: '%',
    amount: 40,
    probe: () => 'ignore',
    note: '戰鬥力不含無視，這一條用打 BOSS 的實際傷害換算',
  },
  {
    id: 'mainFlat',
    name: ({ M }) => `${M}（固定值）`,
    unit: '',
    amount: 100,
    probe: (n) => ({ main: n }),
  },
  {
    id: 'attFlat',
    name: ({ A }) => `${A}（固定值）`,
    unit: '',
    amount: 32,
    probe: (n) => ({ attack: n }),
  },
  {
    id: 'allFlat',
    name: () => '全屬性（固定值）',
    unit: '',
    amount: 20,
    probe: (n) => ({ allFlat: n }),
  },
  {
    id: 'subFlat',
    name: () => '副屬（固定值）',
    unit: '',
    amount: 100,
    probe: (n) => ({ sub: n }),
  },
]

export const BASES: ReadonlyArray<{ id: BaseId; label: (w: { A: string; M: string }) => string }> =
  [
    { id: 'mainPct', label: ({ M }) => `${M}%` },
    { id: 'attPct', label: ({ A }) => `${A}%` },
    { id: 'mainFlat', label: ({ M }) => `${M}（固定值）` },
    { id: 'attFlat', label: ({ A }) => `${A}（固定值）` },
  ]

export interface EfficiencyRow {
  id: string
  /** 「每 40% BOSS 傷害」 */
  label: string
  amount: number
  unit: '%' | ''
  /** 等於多少基準；null＝算不出來（例如無視拿掉之後打不穿） */
  value: number | null
  note?: string
}

/** 打 BOSS 的傷害倍率；防禦打不穿＝0 */
export function defenseFactor(ignore: number, defense: number): number {
  return Math.max(0, 1 - defense * (1 - ignore))
}

export const addIgnore = (base: number, extra: number) => 1 - (1 - base) * (1 - extra)

/** 放大量：% 的量 10 倍、固定值 100 倍 —— 夠大才不會被 floor 吃掉 */
const SCALE = { '%': 10, '': 100 } as const

export function efficiencyTable(
  input: EfficiencyInput,
  base: BaseId,
  amounts: Record<string, number>,
): EfficiencyRow[] | null {
  const p0 = input.powerOf({})
  if (!p0) return null
  const w = { A: input.attackWord, M: input.mainWord }

  /** 每 1 單位的戰鬥力增量 */
  const perUnit = (def: StatDef): number | null => {
    const n = SCALE[def.unit]
    const probe = def.probe(n, w)
    if (probe === 'ignore') {
      const before = defenseFactor(input.ignoreDefense, input.bossDefense)
      if (!before) return null
      const after = defenseFactor(addIgnore(input.ignoreDefense, 0.01), input.bossDefense)
      return (after / before - 1) * p0
    }
    const p = input.powerOf(probe)
    return p === null ? null : (p - p0) / n
  }

  const baseDef = STATS.find((s) => s.id === base)!
  const unit = perUnit(baseDef)
  if (!unit) return null

  const bossDefText = `${Math.round(input.bossDefense * 100)}%`
  return STATS.filter((def) => def.id !== base).map((def) => {
    const amount = amounts[def.id] ?? def.amount
    let gain: number | null
    if (def.id === 'ied') {
      // 無視是乘法疊加，不能「每 1% × 40」：直接算加上那麼多之後的傷害倍率
      const before = defenseFactor(input.ignoreDefense, input.bossDefense)
      gain = before
        ? (defenseFactor(addIgnore(input.ignoreDefense, amount / 100), input.bossDefense) / before -
            1) *
          p0
        : null
    } else {
      const one = perUnit(def)
      gain = one === null ? null : one * amount
    }
    return {
      id: def.id,
      label: `每 ${amount}${def.unit} ${def.name(w)}`,
      amount,
      unit: def.unit,
      value: gain === null ? null : gain / unit,
      note: def.id === 'ied' ? `${def.note}（BOSS 防禦 ${bossDefText}）` : def.note,
    }
  })
}
