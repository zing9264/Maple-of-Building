// 一隻角色留多份快照。
//
// 為什麼需要：官方 API 給的面板含同步當下的 buff，而且遊戲裡改了東西要過一陣子才反映、
// 又查不到「這份資料是幾點的」。只留最後一次的話，好不容易撈到一份乾淨的（無 buff、
// 技能行也抄好了），下一次同步撈到帶 buff 的就把它蓋掉了。所以每次官方資料有變就多留一份，
// 玩家自己挑要用哪一份當基準。
//
// 什麼跟著快照走、什麼跟著角色走：
//   快照 —— 官方給的一切（面板、身上與另外兩組 preset 的道具、時裝、萌獸、身上那件靈魂）、
//           **校正**（技能那行是「跟按同步同一個時間點抄的」，換一份快照它就不對了）、
//           以及 **SET1~3 排了什麼**（裝備與萌獸）—— 玩家是對著某一份快照排的，
//           切走再切回來要原封不動。一開始 SET 是跟著角色走的，結果切快照就把 SET1
//           重設成那一份的身上，玩家排好的東西整個不見。
//   角色 —— 玩家做出來的「東西」：自製道具、自己做的萌獸與靈魂、選了哪件靈魂
//
// 存法：正在用的那一份攤平放在 CharacterRecord 最上層（所有頁面照舊讀），
// 其餘的凍在 snapshots[].data。切換＝把現在的凍起來、把要的那份解凍。

import type { FamiliarData } from '@/building/services/nexonApi'
import type { Calibration } from './calibration'
import { syncedFamiliars } from './familiars'
import { syncedPets } from './pets'
import { pruneSlotMap, type AppItem, type SlotMap } from './inventory'
import type { CharacterSources } from './model'
import type { SoulItem } from './soul'
import type { CharacterRecord, SetId } from '../stores/game'

/** 凍起來的一份：官方給的那一半 */
export interface SnapshotData {
  image: string
  fetchedAt: string
  presetNo: number
  sources: CharacterSources
  familiars: FamiliarData
  warnings: string[]
  /** 同步來的道具（身上＋另外兩組 preset）；玩家自製的不在這裡 */
  items: AppItem[]
  worn: SlotMap
  presetMaps: Record<number, SlotMap>
  /** 身上那件靈魂（帶鎖）；沒啟用就是 null */
  soul: SoulItem | null
  calibration: Calibration
  /** 這一份快照底下排的三組裝備。舊的凍結資料沒有這兩欄 */
  sets?: Record<SetId, SlotMap>
  /** 同上，萌獸 */
  famSets?: Record<SetId, SlotMap>
  /** 同上，寵物與寵物裝備 */
  petSets?: Record<SetId, SlotMap>
}

export interface SnapshotEntry {
  id: string
  /** 玩家取的名字（「無 buff」「打王裝」）；沒取就空字串 */
  label: string
  /** 第一次撈到這份內容的時間 */
  since: string
  /** 最後一次撈到同樣內容的時間 */
  fetchedAt: string
  /** 官方資料的指紋：一樣就是同一份，不另外存 */
  hash: string
  /** 面板戰鬥力與等級，給清單上認得出是哪一份 */
  power: number
  level: number
  /** 正在用的那一份是 null —— 它的內容攤在 CharacterRecord 最上層 */
  data: SnapshotData | null
}

/** 一隻角色最多留幾份。實測一份約 160 KB，localStorage 只有 5 MB —— 三隻角色各 5 份約 2.5 MB */
export const MAX_SNAPSHOTS = 5

let counter = 0
export function newSnapshotId(now = Date.now()): string {
  counter += 1
  return `snap:${now.toString(36)}${counter.toString(36)}`
}

const isSynced = (item: AppItem): boolean => item.kind !== 'made'

export function panelPower(sources: CharacterSources): number {
  return Number(sources.stat.find((entry) => entry.stat_name === '戰鬥力')?.stat_value) || 0
}

/** 把正在用的那一份從最上層抽出來 */
export function freeze(record: CharacterRecord): SnapshotData {
  return {
    image: record.image,
    fetchedAt: record.fetchedAt,
    presetNo: record.presetNo,
    sources: record.sources,
    familiars: record.familiars,
    warnings: record.warnings,
    items: record.items.filter(isSynced),
    worn: record.worn,
    presetMaps: record.presetMaps,
    soul: record.souls.find((soul) => soul.locked) ?? null,
    calibration: record.calibration,
    sets: record.sets,
    famSets: record.famSets,
    petSets: record.petSets,
  }
}

/**
 * 切到另一份快照。
 *
 * 三組 SET 跟著快照走：切走時凍起來，切回來原封不動。
 * 唯一會被拿掉的是指到「已經被刪掉的自製道具」的格子。
 */
export function switchSnapshot(record: CharacterRecord, targetId: string): CharacterRecord {
  if (targetId === record.snapshotId) return record
  const target = record.snapshots.find((entry) => entry.id === targetId)
  if (!target?.data) return record
  const data = target.data

  const frozen = freeze(record)
  const snapshots = record.snapshots.map((entry) => {
    if (entry.id === record.snapshotId) return { ...entry, data: frozen }
    if (entry.id === targetId) return { ...entry, data: null }
    return entry
  })

  const items = [...data.items, ...record.items.filter((item) => !isSynced(item))]
  const fam = syncedFamiliars(data.familiars)
  const famItems = [...fam.items, ...record.madeFamiliars]
  const pets = syncedPets(data.sources.pets)
  const petItems = [...pets.items, ...record.madePets]
  const all = <T>(value: T): Record<SetId, T> => ({ set1: value, set2: value, set3: value })
  const prune = (
    sets: Record<SetId, SlotMap>,
    alive: readonly { id: string }[],
  ): Record<SetId, SlotMap> => ({
    set1: pruneSlotMap(sets.set1, alive as AppItem[]),
    set2: pruneSlotMap(sets.set2, alive as AppItem[]),
    set3: pruneSlotMap(sets.set3, alive as AppItem[]),
  })

  const madeSouls = record.souls.filter((soul) => !soul.locked)
  const souls = data.soul ? [data.soul, ...madeSouls] : madeSouls
  return {
    ...record,
    image: data.image,
    fetchedAt: data.fetchedAt,
    presetNo: data.presetNo,
    sources: data.sources,
    familiars: data.familiars,
    warnings: data.warnings,
    items,
    worn: data.worn,
    presetMaps: data.presetMaps,
    // 舊的凍結資料沒存 SET：沿用現在的 SET2／3，SET1 換成那一份的身上
    sets: prune(data.sets ?? { ...record.sets, set1: { ...data.worn } }, items),
    famSets: prune(data.famSets ?? all({ ...fam.worn }), famItems),
    petSets: prune(data.petSets ?? all({ ...pets.worn }), petItems),
    souls,
    soulId: souls.some((soul) => soul.id === record.soulId) ? record.soulId : (souls[0]?.id ?? ''),
    calibration: data.calibration,
    dataStamp: { hash: target.hash, since: target.since },
    snapshots,
    snapshotId: targetId,
  }
}

/** 刪掉一份（正在用的那一份不能刪 —— 先切到別份） */
export function removeSnapshot(record: CharacterRecord, id: string): CharacterRecord {
  if (id === record.snapshotId) return record
  return { ...record, snapshots: record.snapshots.filter((entry) => entry.id !== id) }
}

/**
 * 超過上限時要丟掉哪幾份：正在用的不丟；先丟沒取名字的（取了名字代表玩家在意），
 * 同一類裡先丟舊的。
 */
export function overflow(entries: readonly SnapshotEntry[], activeId: string): string[] {
  const excess = entries.length - MAX_SNAPSHOTS
  if (excess <= 0) return []
  return entries
    .filter((entry) => entry.id !== activeId)
    .sort(
      (a, b) =>
        Number(Boolean(a.label)) - Number(Boolean(b.label)) || a.since.localeCompare(b.since),
    )
    .slice(0, excess)
    .map((entry) => entry.id)
}

/** 舊存檔沒有快照：把現有的那一份當成第一份 */
export function withSnapshots(record: CharacterRecord): CharacterRecord {
  if (Array.isArray(record.snapshots) && record.snapshots.length) return record
  const id = newSnapshotId(Date.parse(record.fetchedAt) || Date.now())
  return {
    ...record,
    snapshotId: id,
    snapshots: [
      {
        id,
        label: '',
        since: record.dataStamp?.since ?? record.fetchedAt,
        fetchedAt: record.fetchedAt,
        hash: record.dataStamp?.hash ?? '',
        power: panelPower(record.sources),
        level: record.sources.level,
        data: null,
      },
    ],
  }
}

// ── 匯出／匯入的範圍 ──────────────────────────────────

/** 只留正在用的那一份快照。分享與回報問題的預設：檔案小，也不會把舊的快照一起送出去 */
export function onlyActiveSnapshot(record: CharacterRecord): CharacterRecord {
  return {
    ...record,
    snapshots: record.snapshots.filter((entry) => entry.id === record.snapshotId),
  }
}

/**
 * 把匯入的同名角色**併進來**，不蓋掉自己的。
 *
 * 檔案裡的每一份快照變成自己這邊多一份快照（內容一樣的不重複收）；
 * 對方做的道具、萌獸、寵物、靈魂補進自己的清單（同 id 的以自己的為準）。
 * 自己正在用的那一份、SET、校正都不動。
 */
export function mergeCharacter(mine: CharacterRecord, incoming: CharacterRecord): CharacterRecord {
  const frozenIncoming = incoming.snapshots.map((entry) =>
    entry.id === incoming.snapshotId ? { ...entry, data: freeze(incoming) } : entry,
  )

  const snapshots = [...mine.snapshots]
  for (const entry of frozenIncoming) {
    if (!entry.data) continue
    if (entry.hash && snapshots.some((own) => own.hash === entry.hash)) continue
    const id = snapshots.some((own) => own.id === entry.id) ? newSnapshotId() : entry.id
    snapshots.push({ ...entry, id })
  }
  const dropped = new Set(overflow(snapshots, mine.snapshotId))

  const addMissing = <T extends { id: string }>(own: readonly T[], theirs: readonly T[]): T[] => {
    const have = new Set(own.map((item) => item.id))
    return [...own, ...theirs.filter((item) => !have.has(item.id))]
  }

  return {
    ...mine,
    snapshots: snapshots.filter((entry) => !dropped.has(entry.id)),
    items: addMissing(
      mine.items,
      incoming.items.filter((item) => !isSynced(item)),
    ),
    madeFamiliars: addMissing(mine.madeFamiliars, incoming.madeFamiliars ?? []),
    madePets: addMissing(mine.madePets, incoming.madePets ?? []),
    souls: addMissing(
      mine.souls,
      (incoming.souls ?? []).filter((soul) => !soul.locked),
    ),
  }
}
