// 台服星力強化的官方機率與費用。
//
// 來源：新楓之谷《0626(四) 星力系統改編事前說明》（公告日 2025-06-26，V272 2025-07-30 生效）
//   https://maplestory.beanfun.com/bulletin?bid=74681
// 痕跡（破壞後的產物）與修復費用：V280 系統改善（2026-06-24 生效、07-07 修正價格）
//   https://maplestory-event.beanfun.com/eventad/eventad?eventadid=17655
// 抓取日期 2026-09-20。官方自己留了一句「後續版本費率若有調整將另行公告」。
//
// ⚠️ 不要拿韓服的表來套：台服 18→20、23→26 成功率低於韓服，20→22 高於韓服，
//    楓幣費用約韓服的 1.5 倍。兩邊是不同的表。
//
// V272 之後的三件事會直接改變算法：
//   1. **失敗不降星**了（官方：「移除下滑機率」）→ 每一階可以獨立算，期望成本有閉式解。
//   2. 防止破壞只在 15→16、16→17、17→18 可用，費用 ×3（原費用 +200%），破壞率歸零。
//      楓葉點數防爆已移除 → **18★ 之後沒有任何防爆手段**。
//   3. 破壞後變成「痕跡」，星數留著（23★ 以上破壞固定留 22★），要用「相同裝備 ＋ 楓幣」修復。

/** 一階的官方機率；成功＋破壞＋維持＝1（維持＝失敗但不掉星） */
export interface StarOdds {
  /** 從幾星打到幾星（from → from+1） */
  from: number
  success: number
  destroy: number
  keep: number
}

/**
 * 0→1 一路到 29→30。官方原表只有成功／破壞／維持三欄 —— 沒有「降星」欄，
 * 因為 V272 已經把降星整個移除了。
 */
export const STAR_ODDS: readonly StarOdds[] = [
  { from: 0, success: 0.95, destroy: 0, keep: 0.05 },
  { from: 1, success: 0.9, destroy: 0, keep: 0.1 },
  { from: 2, success: 0.85, destroy: 0, keep: 0.15 },
  { from: 3, success: 0.85, destroy: 0, keep: 0.15 },
  { from: 4, success: 0.8, destroy: 0, keep: 0.2 },
  { from: 5, success: 0.75, destroy: 0, keep: 0.25 },
  { from: 6, success: 0.7, destroy: 0, keep: 0.3 },
  { from: 7, success: 0.65, destroy: 0, keep: 0.35 },
  { from: 8, success: 0.6, destroy: 0, keep: 0.4 },
  { from: 9, success: 0.55, destroy: 0, keep: 0.45 },
  { from: 10, success: 0.5, destroy: 0, keep: 0.5 },
  { from: 11, success: 0.45, destroy: 0, keep: 0.55 },
  { from: 12, success: 0.4, destroy: 0, keep: 0.6 },
  { from: 13, success: 0.35, destroy: 0, keep: 0.65 },
  { from: 14, success: 0.3, destroy: 0, keep: 0.7 },
  { from: 15, success: 0.3, destroy: 0.021, keep: 0.679 },
  { from: 16, success: 0.3, destroy: 0.021, keep: 0.679 },
  { from: 17, success: 0.15, destroy: 0.068, keep: 0.782 },
  { from: 18, success: 0.12, destroy: 0.082, keep: 0.798 },
  { from: 19, success: 0.1, destroy: 0.09, keep: 0.81 },
  { from: 20, success: 0.3, destroy: 0.105, keep: 0.595 },
  { from: 21, success: 0.2, destroy: 0.115, keep: 0.685 },
  { from: 22, success: 0.175, destroy: 0.1225, keep: 0.7025 },
  { from: 23, success: 0.085, destroy: 0.18, keep: 0.735 },
  { from: 24, success: 0.085, destroy: 0.18, keep: 0.735 },
  { from: 25, success: 0.08, destroy: 0.18, keep: 0.74 },
  { from: 26, success: 0.07, destroy: 0.186, keep: 0.744 },
  { from: 27, success: 0.05, destroy: 0.19, keep: 0.76 },
  { from: 28, success: 0.03, destroy: 0.194, keep: 0.776 },
  { from: 29, success: 0.01, destroy: 0.198, keep: 0.792 },
]

/**
 * ⚠️ 未經官方確認：V280（2026-06-24）刪掉了「星力捕捉」，並說它的成功率加成
 * 「將永久適用」—— 但**官方沒有公布那個數值**。社群計算機一律用 ×1.05。
 *
 * 所以這裡做成一個可以關掉的係數，預設**關**（照官方公布的數字算）。要確認很容易：
 * 遊戲內的強化框從 V274 起會把機率顯示到小數點第二位，開起來跟我們的數字對一行就知道。
 */
export const CAPTURE_BONUS = { on: false, factor: 1.05, note: '星力捕捉永久加成（官方未公布數值）' }

/** 這一階的實際機率（套用上面那個係數之後；關著就是官方原值） */
export function oddsAt(from: number): StarOdds | null {
  const row = STAR_ODDS.find((entry) => entry.from === from)
  if (!row) return null
  if (!CAPTURE_BONUS.on) return row
  const success = Math.min(1, row.success * CAPTURE_BONUS.factor)
  const rest = 1 - success
  const share = row.destroy + row.keep
  return share > 0
    ? { from, success, destroy: (row.destroy / share) * rest, keep: (row.keep / share) * rest }
    : { from, success, destroy: 0, keep: rest }
}

/**
 * 每一階的費用係數：費用 ≈ 1000 + 裝備等級³ × K(n)，四捨五入到百位。
 *
 * 官方沒有公布公式，只公布了 130／140／150／160／200／250 六個等級的費用表。這組係數是
 * 從官方表反推的 —— 140／150／160／200 四欄在全部 30 階都吻合到 100 楓幣以內（差的是進位）。
 * 0→10 階有乾淨的閉式解：K(n) = (n+1)/36；10 階以上沒有漂亮公式，只能列係數。
 *
 * ⚠️ 兩個官方表自己的異常，照抄不要「修正」：
 *   - Lv250 在 20★ 以上偏離曲線（20→21、22→23…29→30 是曲線的 4/3，21→22 是 5/6）。
 *   - 21→22 比 22→23 貴、20→21 又比 19→20 便宜一大截（費用在 20★ 重置）。
 *     所以「最佳策略」對星數不是單調的，那不是 bug。
 */
const COST_K: readonly number[] = [
  1 / 36,
  2 / 36,
  3 / 36,
  4 / 36,
  5 / 36,
  6 / 36,
  7 / 36,
  8 / 36,
  9 / 36,
  10 / 36,
  1.135336,
  2.611324,
  4.755904,
  7.918558,
  13.997895,
  14.2631,
  17.499709,
  22.276301,
  63.011847,
  108.557474,
  18.576419,
  33.700099,
  23.748441,
  26.64038,
  29.744598,
  33.067246,
  36.614429,
  40.392122,
  44.406304,
  48.662838,
]

/** 官方公布的費用表（楓幣）。有官方值就用官方值，沒有的等級才用係數推 */
const OFFICIAL_COST: Readonly<Record<number, readonly number[]>> = {
  200: [
    223_200, 445_400, 667_700, 889_900, 1_112_100, 1_334_300, 1_556_600, 1_778_800, 2_001_000,
    2_223_200, 9_083_700, 20_891_500, 38_048_200, 63_349_500, 111_984_100, 114_105_800, 139_998_700,
    178_211_400, 504_095_800, 868_460_800, 148_612_400, 269_601_800, 189_988_600, 213_124_000,
    237_957_700, 264_539_000, 292_916_400, 323_138_000, 355_251_400, 389_303_700,
  ],
  250: [
    435_000, 869_100, 1_303_100, 1_737_100, 2_171_100, 2_605_200, 3_039_200, 3_473_200, 3_907_300,
    4_341_300, 17_740_600, 40_802_800, 74_312_000, 123_728_500, 218_718_100, 222_861_900,
    273_434_000, 348_068_200, 984_561_100, 1_696_211_500, 387_009_800, 438_804_400, 494_760_300,
    555_008_800, 619_680_000, 688_902_000, 762_801_400, 841_503_600, 925_132_300, 1_013_810_000,
  ],
}

/** from → from+1 這一階要多少楓幣 */
export function starCost(level: number, from: number): number | null {
  if (from < 0 || from >= COST_K.length) return null
  const official = OFFICIAL_COST[level]
  if (official) return official[from]
  return Math.round((1000 + level ** 3 * COST_K[from]) / 100) * 100
}

/** 防止破壞：只有這三階能開，費用 ×3（官方寫「+200%」），破壞率歸零 */
export const PROTECT_FROM = [15, 16, 17] as const
export const PROTECT_COST_MULTIPLIER = 3
export const canProtect = (from: number): boolean =>
  (PROTECT_FROM as readonly number[]).includes(from)

/**
 * 痕跡修復：破壞之後裝備變成痕跡，星數留著（23★ 以上破壞固定留 22★）。
 * 修復要「相同裝備 ＋ 楓幣」；只付 1 件同樣的裝備則復原到 12★。
 * 這裡只收官方的 Lv200／Lv250 表 —— 其他等級官方同頁也有，要用再補。
 */
export interface RestoreCost {
  stars: number
  /** 要幾件一模一樣的裝備 */
  copies: number
  meso: number
}

const RESTORE: Readonly<Record<number, readonly RestoreCost[]>> = {
  200: [
    { stars: 15, copies: 1, meso: 433_000_000 },
    { stars: 16, copies: 1, meso: 1_420_000_000 },
    { stars: 17, copies: 1, meso: 2_620_000_000 },
    { stars: 18, copies: 1, meso: 5_670_000_000 },
    { stars: 19, copies: 2, meso: 11_100_000_000 },
    { stars: 20, copies: 2, meso: 23_500_000_000 },
    { stars: 21, copies: 3, meso: 29_200_000_000 },
    { stars: 22, copies: 4, meso: 41_000_000_000 },
  ],
  250: [
    { stars: 15, copies: 1, meso: 846_000_000 },
    { stars: 16, copies: 1, meso: 2_760_000_000 },
    { stars: 17, copies: 1, meso: 5_100_000_000 },
    { stars: 18, copies: 1, meso: 11_100_000_000 },
    { stars: 19, copies: 2, meso: 21_600_000_000 },
    { stars: 20, copies: 2, meso: 45_800_000_000 },
    { stars: 21, copies: 3, meso: 57_100_000_000 },
    { stars: 22, copies: 4, meso: 80_100_000_000 },
  ],
}

/** 在這個星數被破壞之後，修好要多少（沒有官方值＝null） */
export function restoreCost(level: number, stars: number): RestoreCost | null {
  const table = RESTORE[level] ?? RESTORE[level >= 250 ? 250 : 200]
  // 23★ 以上破壞，痕跡固定留 22★
  const at = Math.min(stars, 22)
  return table?.find((entry) => entry.stars === at) ?? null
}

export const STARFORCE_META = {
  fetchedAt: '2026-09-20',
  version: 'V272（2025-07-30）',
  source: {
    odds: 'https://maplestory.beanfun.com/bulletin?bid=74681',
    restore: 'https://maplestory-event.beanfun.com/eventad/eventad?eventadid=17655',
  },
}
