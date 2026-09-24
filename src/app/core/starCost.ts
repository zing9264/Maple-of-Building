// 衝星要花多少：自己點 vs 買星力券，取便宜的那一條。純函式。
//
// V272 之後**失敗不會降星**（只會「維持」），所以每一階可以各自獨立算，不用做整條路的 DP：
//
//   從 n 星打到 n+1 星，每次要 C 元，成功率 p、破壞率 r（維持就是再來一次）：
//     T = C/(p+r) + r/(p+r) × (修復費 + T)        ← 破壞了就修好、回到 n 星再打
//   解出來是漂亮的閉式解：
//     **T = (C + r × 修復費) / p**
//
// 所以整段的期望費用就是每一階的 T 加起來。沒有近似、沒有模擬。
//
// 兩個實務上的分界：
//   - 0～14★ 破壞率是 0，15／16／17★ 可以開防爆（費用 ×3、破壞率歸零）
//     → **0★ 衝到 18★ 可以完全不爆裝**。
//   - 18★ 之後沒有任何防爆手段（楓葉點數防爆已移除），每一階都一定有破壞率。
//
// **修復費不是只有楓幣**：官方要「N 件一模一樣的裝備 ＋ 楓幣」，而那 N 件才是大頭 ——
// 它就是基底的市價。所以：
//     一次爆裝的成本 = 官方修復楓幣 + N × 基底市價
// 基底市價是玩家自己填的（材料價目表裡的「裝備基底」），沒填就算不出台幣 —— 那種情況
// 只列楓幣與要賠幾件，不把那幾件當 0，不然「自己點」會永遠看起來比較便宜。
//
// （官方還有第二種修復：只付 1 件裝備、但只復原到 12★。那等於把 12★ 以上的進度全賠掉，
//   要比價得再做一層決策，這一版只算「完全復原」——那是大家實際在用的。）

import {
  canProtect,
  oddsAt,
  PROTECT_COST_MULTIPLIER,
  restoreCost,
  starCost,
} from '@/app/data/tmsStarforce'
import { MESO_PER_TWD } from './scrolls'
import { starTicketPlan, type StarPlan } from './starTickets'

export interface SelfStarStep {
  from: number
  /** 這一階開了防爆（費用 ×3、不會爆） */
  protected: boolean
  /** 這一階的期望費用（楓幣，含爆裝之後重修的錢） */
  meso: number
  /** 這一階的期望爆裝次數 */
  destroys: number
  /** 爆裝重修要幾件一模一樣的裝備（期望值） */
  copies: number
}

export interface SelfStarPlan {
  steps: SelfStarStep[]
  /** 期望總花費（楓幣）。有填基底市價的話，賠掉的裝備也折成楓幣算在裡面 */
  meso: number
  destroys: number
  /** 期望要拿幾件一模一樣的裝備去修 */
  copies: number
  /** 這個數字有沒有把賠掉的裝備算進去；false＝要賠裝備但沒填基底市價 */
  priced: boolean
}

/**
 * 自己點：從 from 星打到 to 星的期望費用。
 * 可以開防爆的階一律開 —— 費用 ×3 但不會爆，實測永遠比賠一件裝備划算。
 *
 * basePriceMeso＝一件白板基底的市價。爆裝要賠 N 件，那幾件照這個折算；沒填就是 null。
 */
export function selfStarPlan(
  level: number,
  from: number,
  to: number,
  basePriceMeso: number | null = null,
): SelfStarPlan | null {
  if (to <= from) return { steps: [], meso: 0, destroys: 0, copies: 0, priced: true }
  const steps: SelfStarStep[] = []
  for (let n = from; n < to; n++) {
    const odds = oddsAt(n)
    const base = starCost(level, n)
    if (!odds || base === null || odds.success <= 0) return null
    const guard = canProtect(n) && odds.destroy > 0
    const cost = guard ? base * PROTECT_COST_MULTIPLIER : base
    const destroy = guard ? 0 : odds.destroy
    const restore = destroy > 0 ? restoreCost(level, n) : null
    if (destroy > 0 && !restore) return null
    // 一次爆裝要賠：官方修復楓幣 ＋ N 件基底
    const perDestroy = restore ? restore.meso + (basePriceMeso ?? 0) * restore.copies : 0
    // T = (C + r × 一次爆裝的成本) / p —— 破壞了就修回同一星再打
    const meso = (cost + destroy * perDestroy) / odds.success
    const destroys = destroy / odds.success
    steps.push({
      from: n,
      protected: guard,
      meso,
      destroys,
      copies: destroys * (restore?.copies ?? 0),
    })
  }
  const copies = steps.reduce((sum, step) => sum + step.copies, 0)
  return {
    steps,
    meso: Math.round(steps.reduce((sum, step) => sum + step.meso, 0)),
    destroys: steps.reduce((sum, step) => sum + step.destroys, 0),
    copies,
    priced: copies === 0 || basePriceMeso !== null,
  }
}

export interface StarRoute {
  label: string
  /** 台幣；null＝算不出來（例如要賠裝備，而那件裝備沒有價） */
  twd: number | null
  meso: number
  /** 自己點才有：期望爆幾件、要幾件同樣的裝備去修 */
  destroys?: number
  copies?: number
  /** 買券才有：用掉哪幾張 */
  tickets?: StarPlan['tickets']
  /** 畫面要說的話（例如「要賠 2 件同樣的裝備」） */
  note: string
}

/**
 * 衝星的兩條路線，便宜的排前面。
 *
 * 自己點要賠裝備的時候（18★ 以上）算不出台幣 —— 那幾件裝備值多少我們不知道，
 * 硬當 0 會讓「自己點」看起來永遠比較便宜。所以那種情況只列楓幣與要賠幾件，
 * 讓玩家自己判斷，比價時排在有價的後面。
 */
export function starRoutes(
  level: number,
  from: number,
  to: number,
  /** 一件白板基底的市價（楓幣）；沒填＝null，那要賠裝備的路線就算不出台幣 */
  basePriceMeso: number | null = null,
): StarRoute[] {
  const routes: StarRoute[] = []

  const self = selfStarPlan(level, from, to, basePriceMeso)
  if (self) {
    const guarded = self.steps.filter((step) => step.protected).length
    const copies = Math.ceil(self.copies)
    routes.push({
      label: '自己點',
      twd: self.priced ? Math.round(self.meso / MESO_PER_TWD) : null,
      meso: self.meso,
      destroys: self.destroys,
      copies: self.copies,
      note:
        self.copies <= 0
          ? guarded
            ? `${guarded} 階開防爆（費用 ×3），不會爆裝`
            : '不會爆裝'
          : self.priced
            ? `期望爆 ${self.destroys.toFixed(1)} 次，含賠 ${copies} 件基底的錢`
            : `期望爆 ${self.destroys.toFixed(1)} 次，要賠 ${copies} 件基底 —— 填了基底市價才算得出錢`,
    })
  }

  const ticket = starTicketPlan(from, to)
  if (ticket) {
    routes.push({
      label: '買星力券',
      twd: Math.round(ticket.meso / MESO_PER_TWD),
      meso: ticket.meso,
      tickets: ticket.tickets,
      note: ticket.tickets.map((t) => t.label.replace('星力', '')).join(' → ') || '不用券',
    })
  }

  return routes.sort((a, b) =>
    a.twd !== null && b.twd !== null ? a.twd - b.twd : a.twd !== null ? -1 : b.twd !== null ? 1 : 0,
  )
}
