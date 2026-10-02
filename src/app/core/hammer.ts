// 白金鎚子：替裝備多開卷軸格，一件最多 5 格。純函式。
//
// 敲一下不一定成功，而且越後面越難 —— 所以「敲滿 5 格」要的不是 5 支，是期望 73 支。
// 製作台讓玩家直接按到想要的格數，支數照機率算期望，不用真的去賭。
//
// ⚠️ 機率**不是官方公告**。官方沒有公布白金鎚子的成功率，這組是巴哈玩家收集實測資料
// 推出來的（Vamos27，兩組重複 n=43、40）：
//   https://home.gamer.com.tw/creationDetail.php?sn=4716678
// 社群裡另外流傳 50/25/10/5/2 與 60/45/30/15/5 兩組，沒有樣本佐證。
// 哪天官方公布了，改這一張表就好。

/** 第 n 格（從 1 起算）的成功率 */
export const HAMMER_ODDS: readonly number[] = [0.6, 0.3, 0.125, 0.05, 0.025]
export const HAMMER_MAX = HAMMER_ODDS.length

/** 價目表裡的 id（楓幣計價，跟卷軸、星力券放同一份） */
export const HAMMER_ID = 'hammer.platinum'

const clamp = (n: number): number => Math.max(0, Math.min(HAMMER_MAX, Math.floor(n) || 0))

/**
 * 從已經開了 from 格敲到 to 格，期望要幾支。
 * 失敗只是白費一支（不扣格、不壞裝），所以每一格就是幾何分布：1 / 成功率。
 */
export function expectedHammers(to: number, from = 0): number {
  let sum = 0
  for (let i = clamp(from); i < clamp(to); i++) sum += 1 / HAMMER_ODDS[i]
  return sum
}

/** 下一格的成功率；已經敲滿＝null */
export const nextHammerOdds = (opened: number): number | null =>
  clamp(opened) < HAMMER_MAX ? HAMMER_ODDS[clamp(opened)] : null
