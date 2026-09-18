// 把 API 的萌獸資料轉成本地的萌獸清單。
//
// 為什麼值得一個獨立的純函式：這是「遊戲真實狀態 → 我們的模型」的唯一入口，
// 對錯直接反映在戰鬥力上，而它完全不需要 store 或網路就能驗證。
//
// 這也讓萌獸不用再手動輸入 —— API 的 option_value 是**實際生效的數值**
// （暗黑半人馬是魔攻 14%、終傷 20%），不是詞條表上的滿值。

import { familiarLineFromApi } from '../data/familiarLines'
import {
  LINES_PER_FAMILIAR,
  MAX_BOND_SLOTS,
  type Familiar,
  type FamiliarLine,
} from '../stores/familiar'
import type { FamiliarData, FamiliarEntry, FamiliarLinkSlot } from '../services/nexonApi'

/** 沒登錄羈絆時 API 給的 slot_id */
const NOT_LINKED = 'not link'

/**
 * id 直接用萌獸名稱衍生，不用隨機值。
 *
 * 重新同步時要能認出「這是同一隻」—— 隨機 id 會讓每次同步都變成全新的一批，
 * 位置與玩家的調整全部歸零。名稱在遊戲裡是唯一的，拿來當 id 剛好。
 */
export function familiarIdFor(name: string): string {
  return `api:${name}`
}

export function toLines(entry: FamiliarEntry): FamiliarLine[] {
  const lines = (entry.option ?? [])
    .slice()
    .sort((a, b) => (a.option_no ?? 0) - (b.option_no ?? 0))
    .map((option) => ({
      name: familiarLineFromApi(option.option_name ?? ''),
      value: Number(option.option_value ?? 0) || 0,
    }))

  while (lines.length < LINES_PER_FAMILIAR) lines.push({ name: '', value: 0 })
  return lines.slice(0, LINES_PER_FAMILIAR)
}

/**
 * 位置：summoned_flag 決定召喚中，slot_id 決定羈絆。
 *
 * 兩者是分開的欄位，理論上不會同時成立；真的同時成立時以召喚中為準，
 * 因為召喚中只有一格、比較不會是誤讀。
 */
export function toSlot(
  entry: FamiliarEntry,
  linkSlots: readonly FamiliarLinkSlot[] = [],
): Familiar['slot'] {
  if (entry.summoned_flag === 'true') return 'summon'
  if (entry.slot_id && entry.slot_id !== NOT_LINKED) {
    // 羈絆格有期限（expire_date）。格子過期了，萌獸還掛在上面也不會生效
    const slot = linkSlots.find((item) => item.slot_id === entry.slot_id)
    return slot && slot.active_flag !== 'true' ? null : 'bond'
  }
  return null
}

/**
 * 登錄過的才收 —— 沒登錄的卡片不會生效，收進來只會讓清單多出一堆不影響數值的項目。
 *
 * familiar_state 有兩個值都算登錄過：`registered`（登錄了、沒放羈絆）與 `linked`
 * （**放在羈絆格上**）。原本只認 registered，於是羈絆萌獸一隻都收不到 ——
 * 正好是最該算的那幾隻（陰陽師實測：綠海馬 INT% 4+4 整隻不見）。
 * 保險起見，召喚中或佔著羈絆格的，不管 state 寫什麼都收。
 */
export function isActiveEntry(
  entry: FamiliarEntry,
  linkSlots: readonly FamiliarLinkSlot[] = [],
): boolean {
  return toSlot(entry, linkSlots) !== null
}

export function familiarsFromApi(data: FamiliarData | undefined): Familiar[] {
  const entries = data?.entries ?? []
  const out: Familiar[] = []
  const seen = new Set<string>()

  for (const entry of entries) {
    const name = entry.familiar_name?.trim()
    const registered = entry.familiar_state === 'registered' || entry.familiar_state === 'linked'
    if (!name || (!registered && !isActiveEntry(entry, data?.linkSlots))) continue
    const id = familiarIdFor(name)
    if (seen.has(id)) continue
    seen.add(id)

    out.push({
      id,
      name,
      grade: '傳說',
      category: entry.familiar_grade ?? undefined,
      lines: toLines(entry),
      slot: toSlot(entry, data?.linkSlots),
    })
  }

  return enforceSlotLimits(out)
}

/**
 * 把位置壓回遊戲的規則：召喚中一隻、羈絆最多 MAX_BOND_SLOTS 格。
 *
 * 匯入是直接寫進 store 的，繞過了 setSlot() 的檢查。API 照理不會回不合法的
 * 狀態，但萬一回了，後果是安靜地算錯而不是報錯 —— summoned 用 find() 只取第一隻，
 * active 卻兩隻都算，於是標題顯示一隻、終傷卻多算一份。
 * 這一頁的價值就在「數字跟遊戲面板對得上」，寧可多這幾行。
 */
function enforceSlotLimits(familiars: Familiar[]): Familiar[] {
  let summons = 0
  let bonds = 0
  for (const item of familiars) {
    if (item.slot === 'summon' && ++summons > 1) item.slot = null
    else if (item.slot === 'bond' && ++bonds > MAX_BOND_SLOTS) item.slot = null
  }
  return familiars
}
