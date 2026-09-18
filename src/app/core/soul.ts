// 靈魂武器：角色層級的道具，不隨 SET 切換，有自己的製作台。
//
// API 把靈魂掛在武器上回傳（soul_weapon_*），但對玩家來說它是獨立的一格：
// 換武器靈魂照樣在，想比的是「烙印洗成別條會差多少」。所以同步時把它從武器上
// 拆下來變成一件帶鎖的道具，玩家可以另外做幾件來換著比。
//
// 三個數值各自的去向（陰陽師實測，2026-09-18）：
//   共鳴的攻擊力／魔力  → 遊戲列在提示框的「技能」那一行，跟著玩家抄的技能行一起處理，
//                          這裡只顯示、不進加總
//   烙印（全屬性 +4%）  → 進 ％ 數值。補上之後 LUK 與面板完全相同
//   鬥志                → 主動 buff，不進面板

import type { EquipmentItem } from '@/building/services/nexonApi'

export interface SoulItem {
  id: string
  /** 同步來的那一件：唯讀，每次同步重設 */
  locked: boolean
  name: string
  /** 階級 1~10 */
  grade: number
  /** 等級 1~100 */
  level: number
  /** 烙印，跟潛能一樣是一行文字（「全屬性 +4%」）；沒有就空字串 */
  option: string
}

export const WORN_SOUL_ID = 'worn:soul'

/**
 * 共鳴給的攻擊力／魔力。官方表可以壓成兩段線性：
 *   Lv 1–60 ＝ 等級 + 20；Lv 61–100 ＝ 80 + (等級 − 60) × 2
 * 三筆實測都吻合：Lv16 → 36、Lv61 → 82、Lv69 → 98。
 */
export function resonanceAttack(level: number): number {
  const lv = Math.max(0, Math.min(100, Math.floor(level)))
  if (lv <= 0) return 0
  return lv <= 60 ? lv + 20 : 80 + (lv - 60) * 2
}

type SoulFields = {
  soul_weapon_grade?: string | null
  soul_weapon_level?: string | null
  soul_weapon_option?: string | null
}

/** 從同步回來的武器上把靈魂拆下來。沒啟用靈魂武器就是 null */
export function soulFromWeapon(weapon: EquipmentItem | null | undefined): SoulItem | null {
  if (!weapon) return null
  const fields = weapon as EquipmentItem & SoulFields
  const grade = Number(fields.soul_weapon_grade) || 0
  const level = Number(fields.soul_weapon_level) || 0
  const lines = [fields.soul_weapon_option, weapon.soul_option].filter(Boolean)
  if (!grade && !level && !lines.length) return null
  return {
    id: WORN_SOUL_ID,
    locked: true,
    name: weapon.soul_name || '身上的靈魂',
    grade,
    level,
    option: lines.join('、'),
  }
}

/** 烙印的常見種類。數值依階級不同，由玩家自己填 —— 官方表十階 × 二十幾條，之後再收 */
export const SOUL_OPTION_KINDS: ReadonlyArray<{ label: string; percent: boolean }> = [
  { label: '全屬性', percent: true },
  { label: 'STR', percent: true },
  { label: 'DEX', percent: true },
  { label: 'INT', percent: true },
  { label: 'LUK', percent: true },
  { label: '攻擊力', percent: true },
  { label: '魔法攻擊力', percent: true },
  { label: '攻擊Boss怪物時傷害', percent: true },
  { label: '傷害', percent: true },
  { label: '無視怪物防禦率', percent: true },
  { label: '爆擊機率', percent: true },
]

export function soulOptionText(label: string, value: number, percent = true): string {
  return value > 0 ? `${label} +${value}${percent ? '%' : ''}` : ''
}

/** 把「全屬性 +4%」拆回種類與數字，給製作台的欄位用 */
export function parseSoulOption(option: string): { label: string; value: number } {
  const match = /^(.+?)\s*\+\s*(\d+(?:\.\d+)?)%?$/.exec(option.split('、')[0]?.trim() ?? '')
  return match ? { label: match[1], value: Number(match[2]) } : { label: '', value: 0 }
}

/**
 * 同步之後的靈魂清單：帶鎖的那件換成新的，玩家自己做的留著。
 * 選中的那件不見了（不該發生，但存檔可能被手改）就退回身上那件。
 */
export function mergeSouls(
  previous: readonly SoulItem[],
  selectedId: string,
  synced: SoulItem | null,
): { souls: SoulItem[]; soulId: string } {
  const made = previous.filter((soul) => !soul.locked)
  const souls = synced ? [synced, ...made] : made
  const soulId = souls.some((soul) => soul.id === selectedId) ? selectedId : (souls[0]?.id ?? '')
  return { souls, soulId }
}
