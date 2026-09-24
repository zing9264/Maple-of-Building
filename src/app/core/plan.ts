// 升級路線：把「每件候選的提升」與「每件候選的價錢」排成一條順序。純函式。
//
// 每一步挑「現在買得起、每元提升最多」的一件；換上去之後重算其他候選（套裝件數會變）。
// 錢不夠就等下個月的收入。同一格只留最後換上的那件。
// 候選只看**有價**的道具；順序從價錢與提升排，不讀 SET 1→2→3（那三欄沒有順序）。
//
// 「狀態」對規劃器是不透明的：候選自己知道怎麼把自己套上去（apply），規劃器只負責疊與比。
// 這樣物品欄裡的真道具（換格子）與還沒做出來的升級階段（蓋一件虛擬的上去）可以混在一起排。

export interface Candidate<S = unknown> {
  id: string
  slot: string
  name: string
  /** 台幣；0＝不花錢（例如只花方塊、而方塊沒折台幣） */
  twd: number
  /** 方塊耗量：哪一種各幾顆（顯示與加總用） */
  cubes?: Array<{ name: string; count: number }>
  /** 鎖詞用掉的神祕的氣息 */
  essence?: number
  /** 要用神祕的氣息鎖幾次（一週 4 次） */
  locks?: number
  /** 換上這一件之後的狀態 */
  apply: (state: S) => S
}

export interface PlanInput<S> {
  budget: number
  monthly: number
  months: number
  start: S
  candidates: ReadonlyArray<Candidate<S>>
  powerOf: (state: S) => number | null
}

export interface PlanStep<S> {
  candidate: Candidate<S>
  /** 第幾個月買（0＝現在） */
  month: number
  /** 氣息排到第幾週（沒用氣息＝null） */
  weeks: [number, number] | null
  gain: number
  powerAfter: number
  moneyLeft: number
  state: S
}

export interface PlanResult<S> {
  steps: Array<PlanStep<S>>
  startPower: number
  /** 提升 ≤ 0、或規劃期內買不起的 */
  skipped: Array<{ candidate: Candidate<S>; reason: string }>
  spent: number
}

export function planRoute<S>(input: PlanInput<S>): PlanResult<S> {
  const startPower = input.powerOf(input.start) ?? 0
  let state = input.start
  let power = startPower
  let money = input.budget
  let month = 0
  let lockWeeks = 0
  let spent = 0
  const remaining = [...input.candidates]
  const steps: Array<PlanStep<S>> = []
  const skipped: PlanResult<S>['skipped'] = []

  while (remaining.length) {
    // 每件在「現在這套」上換上去的提升
    const scored = remaining.map((candidate) => {
      const next = candidate.apply(state)
      const after = input.powerOf(next) ?? power
      return { candidate, next, gain: after - power, after }
    })
    // 沒有提升的直接剔除（換上去反而變弱）
    for (const entry of scored.filter((s) => s.gain <= 0)) {
      skipped.push({ candidate: entry.candidate, reason: '換上去沒有提升' })
      remaining.splice(remaining.indexOf(entry.candidate), 1)
    }
    const useful = scored.filter((s) => s.gain > 0)
    if (!useful.length) break

    const affordable = useful.filter((s) => s.candidate.twd <= money)
    if (!affordable.length) {
      if (month >= input.months || input.monthly <= 0) {
        for (const s of useful) {
          skipped.push({ candidate: s.candidate, reason: `規劃的 ${input.months} 個月內存不到` })
        }
        break
      }
      month += 1
      money += input.monthly
      continue
    }
    // 每元提升最多；不花錢的排最前面
    const ratio = (s: (typeof affordable)[number]) =>
      s.candidate.twd > 0 ? s.gain / s.candidate.twd : Number.POSITIVE_INFINITY
    affordable.sort((a, b) => ratio(b) - ratio(a) || b.gain - a.gain)
    const best = affordable[0]

    let weeks: [number, number] | null = null
    if (best.candidate.locks) {
      const from = Math.floor(lockWeeks / 4) + 1
      lockWeeks += best.candidate.locks
      weeks = [from, Math.max(from, Math.ceil(lockWeeks / 4))]
    }
    money -= best.candidate.twd
    spent += best.candidate.twd
    state = best.next
    power = best.after
    steps.push({
      candidate: best.candidate,
      month,
      weeks,
      gain: best.gain,
      powerAfter: power,
      moneyLeft: money,
      state,
    })
    remaining.splice(remaining.indexOf(best.candidate), 1)
    // 同一格後來又換了一件：之前那件就沒用了，不影響排序，只是最後那件會蓋掉
  }

  return { steps, startPower, skipped, spent }
}

/** 把步驟照月份分組（時間軸的一段） */
export function groupByMonth<S>(
  steps: ReadonlyArray<PlanStep<S>>,
): Array<{ month: number; steps: Array<PlanStep<S>> }> {
  const groups: Array<{ month: number; steps: Array<PlanStep<S>> }> = []
  for (const step of steps) {
    const last = groups[groups.length - 1]
    if (last && last.month === step.month) last.steps.push(step)
    else groups.push({ month: step.month, steps: [step] })
  }
  return groups
}
