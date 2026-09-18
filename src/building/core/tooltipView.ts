// 把基準的各個來源排成遊戲屬性視窗提示框的樣子。
//
// 遊戲的提示框分三段 ——［基本數值］［% 數值］［% 未套用數值］—— 每段一行一個來源。
// 我們的來源照同樣的三個桶子分，所以排出來可以跟遊戲畫面**逐行對**：
// 哪一行數字不一樣，就是那個來源算錯或漏了。這比只看總數有用得多 ——
// 總數對得上不代表拆得對。
//
// 遊戲的分法比我們粗：寵物裝備、寶石都算在「裝備道具」裡（實測魔攻 3578 + 315 = 3893）。
// 這裡照遊戲的名字合併，不然玩家會找不到「寵物」那一行。

import type { BaselineSource } from './baseline'
import type { StatKey } from './optionParser'

export interface TooltipRow {
  /** 遊戲提示框上的名稱 */
  label: string
  value: number
  /** 這一行是玩家手填的（技能、師徒），不是從 API 推導的 */
  manual: boolean
}

export interface TooltipView {
  flat: TooltipRow[]
  percent: TooltipRow[]
  noApply: TooltipRow[]
  totals: { flat: number; percent: number; noApply: number }
}

/** 我們的來源名稱 → 遊戲提示框上的名稱 */
function gameLabel(label: string): string {
  if (label === 'AP配點') return '基本'
  if (label === '裝備' || label === '寵物' || label === '靈魂武器' || label.startsWith('寶石'))
    return '裝備道具'
  return label.replace('（手填）', '')
}

const round2 = (value: number): number => Math.round(value * 100) / 100

function rowsOf(
  sources: readonly BaselineSource[],
  bucket: 'flat' | 'percent' | 'noApply',
  key: StatKey,
): TooltipRow[] {
  const rows = new Map<string, TooltipRow>()
  for (const source of sources) {
    const value = Number(source[bucket][key] ?? 0)
    if (!value) continue
    const label = gameLabel(source.label)
    const existing = rows.get(label)
    if (existing) existing.value = round2(existing.value + value)
    else rows.set(label, { label, value: round2(value), manual: source.label.includes('手填') })
  }
  return [...rows.values()]
}

export function tooltipView(sources: readonly BaselineSource[], key: StatKey): TooltipView {
  const flat = rowsOf(sources, 'flat', key)
  const percent = rowsOf(sources, 'percent', key)
  const noApply = rowsOf(sources, 'noApply', key)
  const sum = (rows: TooltipRow[]) => round2(rows.reduce((total, row) => total + row.value, 0))
  return {
    flat,
    percent,
    noApply,
    totals: { flat: sum(flat), percent: sum(percent), noApply: sum(noApply) },
  }
}
