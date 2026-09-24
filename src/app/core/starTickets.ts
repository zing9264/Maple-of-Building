// 星力強化券的價格（2026-09-19 拍賣場 7 日平均單個交易價）。第二版才算進花費，先列在價目表。
//
// 指定券 N：從更低的星直接跳到 N 星。突破券 N：要先 N−1 星，+1 星。
// 之後的算法是對星數做 DP、取總價最低的組合（見需求文件〈星力的定價〉）。

export interface StarTicket {
  label: string
  kind: 'assign' | 'break'
  /** 用完之後是幾星 */
  to: number
  meso: number
  /** 沒有 7 日平均，用當時的最低價 */
  lowestOnly?: boolean
}

const 億 = 100_000_000

export const STAR_TICKETS: readonly StarTicket[] = [
  { label: '指定券 → 15 星', kind: 'assign', to: 15, meso: 0.2533 * 億 },
  { label: '指定券 → 16 星', kind: 'assign', to: 16, meso: 1.5047 * 億 },
  { label: '指定券 → 17 星', kind: 'assign', to: 17, meso: 10.9757 * 億 },
  { label: '指定券 → 18 星', kind: 'assign', to: 18, meso: 22.7404 * 億 },
  { label: '指定券 → 19 星', kind: 'assign', to: 19, meso: 66.7437 * 億 },
  { label: '指定券 → 20 星', kind: 'assign', to: 20, meso: 227.9909 * 億 },
  { label: '指定券 → 21 星', kind: 'assign', to: 21, meso: 363.3333 * 億 },
  { label: '突破券 20 → 21 星', kind: 'break', to: 21, meso: 130.0011 * 億 },
  { label: '突破券 21 → 22 星', kind: 'break', to: 22, meso: 327.4583 * 億 },
  { label: '突破券 22 → 23 星', kind: 'break', to: 23, meso: 385.918 * 億 },
  { label: '突破券 23 → 24 星', kind: 'break', to: 24, meso: 893.7037 * 億 },
  { label: '突破券 24 → 25 星', kind: 'break', to: 25, meso: 3777.7777 * 億, lowestOnly: true },
]

/** 券的 id：價目表與玩家改價都用這個 */
export const ticketId = (ticket: StarTicket): string => `star.${ticket.kind}.${ticket.to}`

export interface StarPlan {
  /** 用掉哪幾張（照順序） */
  tickets: StarTicket[]
  meso: number
}

/**
 * 從 from 星衝到 to 星最便宜的券組合。
 *
 * 指定券 N 是「直接跳到 N 星」—— 只要現在低於 N 星就能用，所以它自成一條路；
 * 突破券 N 是「N−1 → N」，要一張一張疊。對星數做 DP：
 *   到 N 星最便宜 = min(指定券 N, 到 N−1 星最便宜 + 突破券 N)
 * 湊不齊（中間缺券）就回 null —— 缺就是缺，不要用估的補。
 */
export function starTicketPlan(from: number, to: number): StarPlan | null {
  if (to <= from) return { tickets: [], meso: 0 }
  const assign = new Map<number, StarTicket>()
  const breaks = new Map<number, StarTicket>()
  for (const ticket of STAR_TICKETS)
    (ticket.kind === 'assign' ? assign : breaks).set(ticket.to, ticket)

  // best[n] = 從 from 星到 n 星最便宜的那條路
  const best = new Map<number, StarPlan>([[from, { tickets: [], meso: 0 }]])
  for (let n = from + 1; n <= to; n++) {
    const options: StarPlan[] = []
    const direct = assign.get(n)
    if (direct) options.push({ tickets: [direct], meso: direct.meso })
    const step = breaks.get(n)
    const prev = best.get(n - 1)
    if (step && prev)
      options.push({ tickets: [...prev.tickets, step], meso: prev.meso + step.meso })
    if (!options.length) continue
    options.sort((a, b) => a.meso - b.meso)
    best.set(n, options[0])
  }
  return best.get(to) ?? null
}
