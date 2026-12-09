// 整個程式的資料：同步過的角色，各自的物品欄、三組 SET、校正。
//
// 一隻角色一份，切角色就是切整份 —— 物品欄跟校正都是跟著角色走的
// （技能每個職業不同，裝備當然也不同）。
//
// 「身上」不是一個 SET：它是同步當下的事實，唯讀。SET1~3 才是玩家排的。
// 唯一的例外是每次同步會把 SET1 重設成身上那一組，讓比對表打開就有東西可看。

import { acceptHMRUpdate, defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import type { FamiliarData, RawCharacterData } from '@/building/services/nexonApi'
import { emptyCalibration, type Calibration } from '../core/calibration'
import {
  assignSlot,
  duplicateItem,
  equipmentOf,
  mergeSync,
  normalizePart,
  presetLoadout,
  pruneSlotMap,
  type AppItem,
  type SlotMap,
} from '../core/inventory'
import {
  blankFamiliar,
  duplicateFamiliar,
  syncedFamiliars,
  type FamiliarItem,
} from '../core/familiars'
import type { CharacterSources } from '../core/model'
import { duplicatePet, petSlotKind, syncedPets, type PetItem } from '../core/pets'
import { mergeSouls, soulFromWeapon, type SoulItem } from '../core/soul'
import {
  freeze,
  newSnapshotId,
  overflow,
  panelPower,
  mergeCharacter,
  removeSnapshot as dropSnapshot,
  switchSnapshot,
  withSnapshots,
  type SnapshotEntry,
} from '../core/snapshots'

const STORAGE_KEY = 'mb2.game'

export const SET_IDS = ['set1', 'set2', 'set3'] as const
export type SetId = (typeof SET_IDS)[number]

export interface CharacterRecord {
  name: string
  world: string
  image: string
  fetchedAt: string
  /** 遊戲裡同步當下啟用的裝備 preset */
  presetNo: number
  sources: CharacterSources
  /** 萌獸原始資料；切角色時要重新匯入萌獸 store */
  familiars: FamiliarData
  warnings: string[]
  items: AppItem[]
  /** 身上那一組：格子 → 道具 id */
  worn: SlotMap
  /** 遊戲三組 preset 各自的內容，給「載入遊戲 P2」用 */
  presetMaps: Record<number, SlotMap>
  sets: Record<SetId, SlotMap>
  /** 三組 SET 各自的萌獸：格子（summon／bond1~3／bondVip）→ 萌獸 id。身上那一組從 familiars 推 */
  famSets: Record<SetId, SlotMap>
  /** 玩家自己做的萌獸。同步來的不存 —— 每次從 familiars 推出來 */
  madeFamiliars: FamiliarItem[]
  /** 三組 SET 各自的寵物與寵物裝備：格子（pet0~2／petGear0~2）→ id。身上那一組從 sources.pets 推 */
  petSets: Record<SetId, SlotMap>
  /** 從別隻角色複製來的、或自己改過的寵物與寵物裝備 */
  madePets: PetItem[]
  /** 靈魂武器：角色層級的道具，不隨 SET 切換。第一件是同步來的（帶鎖） */
  souls: SoulItem[]
  /** 目前裝著哪一件靈魂 */
  soulId: string
  /**
   * 官方資料的指紋。API 不給「這份資料是幾點的」（date 一律 null、沒有 Last-Modified），
   * 而且遊戲裡改了東西要過一陣子才會反映。唯一能知道的是「跟上次撈到的一不一樣」：
   * since 是第一次撈到這份內容的時間，一樣就表示官方那邊還沒更新。
   */
  dataStamp?: { hash: string; since: string }
  /**
   * 玩家標記「不可改造」的活動裝，記道具名稱 —— 同步來的道具每次同步都換一個 id，
   * 記名稱重新同步後標記才還在。
   */
  eventNames?: string[]
  /**
   * 三組 SET 各戴誰的稱號：角色名（自己＝自己的名字）；空字串＝不戴。沒設定＝身上那個。
   * 稱號是道具、可以換，但沒有打造要素 —— 候選就是同步過的每一隻角色身上的稱號。
   */
  titleSets?: Partial<Record<SetId, string>>
  calibration: Calibration
  /**
   * 這隻角色留著的每一份快照。正在用的那一份內容攤在上面這些欄位，
   * 其餘的凍在各自的 data 裡 —— 見 core/snapshots.ts。
   */
  snapshots: SnapshotEntry[]
  snapshotId: string
}

/** 面板＋身上裝備＋時裝的指紋。只用來比「有沒有變」，不用防碰撞 */
export function fingerprint(raw: RawCharacterData): string {
  const text = JSON.stringify([
    raw.stat.final_stat,
    raw.equipment.map((item) => [item.item_equipment_slot, item.item_name, item.item_total_option]),
    raw.cashItems.map((item) => item.cash_item_name),
    raw.presetNo,
  ])
  let hash = 5381
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0
  return (hash >>> 0).toString(36)
}

/** 身上那把武器（靈魂是從它身上拆下來的） */
function wornWeapon(items: readonly AppItem[], worn: SlotMap) {
  return items.find((item) => item.id === worn['武器'])?.api ?? null
}

/** 舊存檔沒有萌獸那兩欄：三組都從身上那一組開始 */
function withFamiliars(record: CharacterRecord): CharacterRecord {
  if (record.famSets && Array.isArray(record.madeFamiliars)) return record
  const worn = syncedFamiliars(record.familiars).worn
  return {
    ...record,
    madeFamiliars: record.madeFamiliars ?? [],
    famSets: record.famSets ?? { set1: { ...worn }, set2: { ...worn }, set3: { ...worn } },
  }
}

/** 舊存檔沒有寵物那兩欄：三組都從身上那一組開始 */
function withPets(record: CharacterRecord): CharacterRecord {
  if (record.petSets && Array.isArray(record.madePets)) return record
  const worn = syncedPets(record.sources.pets).worn
  return {
    ...record,
    madePets: record.madePets ?? [],
    petSets: record.petSets ?? { set1: { ...worn }, set2: { ...worn }, set3: { ...worn } },
  }
}

/** 舊存檔沒有靈魂那兩欄：從身上的武器補出來 */
function withSouls(record: CharacterRecord): CharacterRecord {
  if (Array.isArray(record.souls)) return record
  const merged = mergeSouls([], '', soulFromWeapon(wornWeapon(record.items, record.worn)))
  return { ...record, ...merged }
}

/** 把一筆可能是舊格式的角色紀錄補齊成現在的形狀。讀存檔與匯入都走這裡 */
export function normalizeRecord(record: CharacterRecord): CharacterRecord {
  return withSnapshots(withPets(withFamiliars(withSouls(withPartsFixed(record)))))
}

/** 舊存檔裡 API 回 "(Unknown)" 的副武器，讀進來時補上部位（見 normalizePart） */
function withPartsFixed(record: CharacterRecord): CharacterRecord {
  if (!record.items?.some((item) => normalizePart(item.api) !== item.api)) return record
  return {
    ...record,
    items: record.items.map((item) => ({ ...item, api: normalizePart(item.api) })),
  }
}

interface Persisted {
  active: string
  characters: Record<string, CharacterRecord>
}

function load(): Persisted {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Persisted | null
    if (parsed && typeof parsed === 'object' && parsed.characters) {
      const characters = Object.fromEntries(
        Object.entries(parsed.characters as Record<string, CharacterRecord>).map(
          ([name, record]) => [name, normalizeRecord(record)],
        ),
      )
      return { active: String(parsed.active ?? ''), characters }
    }
  } catch {
    // 壞掉的存檔當作沒有 —— 重新同步一次就回來了
  }
  return { active: '', characters: {} }
}

export const useGameStore = defineStore('app.game', () => {
  const initial = load()
  const characters = ref<Record<string, CharacterRecord>>(initial.characters)
  const activeName = ref(initial.active)
  const lastError = ref('')
  /**
   * 最近一次同步的原始 API 回應（角色名 → 端點 → JSON），給偵錯頁看。
   * 只留在記憶體：一隻角色幾百 KB，存進 localStorage 會把額度吃光。
   */
  const rawResponses = shallowRef<
    Record<string, { fetchedAt: string; responses: Record<string, unknown> }>
  >({})

  const active = computed<CharacterRecord | null>(() => characters.value[activeName.value] ?? null)
  const names = computed(() => Object.keys(characters.value))

  watch(
    [characters, activeName],
    () => {
      try {
        const data: Persisted = { active: activeName.value, characters: characters.value }
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
        lastError.value = ''
      } catch (error) {
        lastError.value = `存檔失敗：${(error as Error).message}`
      }
    },
    { deep: true },
  )

  /**
   * 把一次同步的結果寫進來。回傳那隻角色的名字。
   *
   * 官方給的內容跟某一份既有快照一模一樣 → 回到那一份、就地更新，不另外存。
   * 不一樣 → 把現在這份凍起來，多一份新的。校正從現在這份複製過去當起點
   * （師徒、活動技能多半沒變；技能那行要不要重抄由對帳告訴玩家）。
   */
  function applySync(raw: RawCharacterData): string {
    const name = raw.basic.character_name
    const hash = fingerprint(raw)
    const now = new Date().toISOString()

    let previous: CharacterRecord | undefined = characters.value[name]
    const same = previous?.snapshots.find((entry) => entry.hash === hash)
    if (previous && same) previous = switchSnapshot(previous, same.id)

    const merged = mergeSync(previous?.items ?? [], {
      presetNo: raw.presetNo,
      equipment: raw.equipment,
      presets: raw.presets,
    })

    const sources: CharacterSources = {
      job: raw.basic.character_class,
      level: raw.basic.character_level,
      stat: raw.stat.final_stat,
      setEffects: raw.setEffects,
      pets: raw.pets ?? [],
      symbols: raw.symbols,
      hyperStat: raw.hyperStat,
      ...(raw.hyperStatRemain !== null && raw.hyperStatRemain !== undefined
        ? { hyperStatRemain: raw.hyperStatRemain }
        : {}),
      hexaStat: raw.hexaStat,
      union: raw.union,
      ability: raw.ability,
      title: raw.title,
      cashItems: raw.cashItems,
      // 沒撈到就不放這一欄：跟舊存檔一樣當「不知道」，畫面會請玩家重新同步
      ...(raw.beginnerSkills ? { beginnerSkills: raw.beginnerSkills } : {}),
    }

    const fam = syncedFamiliars(raw.familiars)
    const famItems = [...fam.items, ...(previous?.madeFamiliars ?? [])] as unknown as AppItem[]

    const pets = syncedPets(sources.pets)
    const petItems = [...pets.items, ...(previous?.madePets ?? [])] as unknown as AppItem[]

    const meta = { fetchedAt: now, power: panelPower(sources), level: sources.level }
    const snapshotId = same?.id ?? newSnapshotId()
    let snapshots: SnapshotEntry[]
    if (previous && same) {
      snapshots = previous.snapshots.map((entry) =>
        entry.id === same.id ? { ...entry, ...meta } : entry,
      )
    } else {
      const frozen = previous ? freeze(previous) : null
      snapshots = [
        ...(previous?.snapshots ?? []).map((entry) =>
          entry.id === previous?.snapshotId ? { ...entry, data: frozen } : entry,
        ),
        { id: snapshotId, label: '', since: now, hash, data: null, ...meta },
      ]
    }
    const dropped = new Set(overflow(snapshots, snapshotId))
    snapshots = snapshots.filter((entry) => !dropped.has(entry.id))

    // 新的一份要有自己的校正：跟凍起來的那份共用同一個物件的話，改這份會連舊的一起改掉
    const calibration: Calibration = previous
      ? same
        ? previous.calibration
        : (JSON.parse(JSON.stringify(previous.calibration)) as Calibration)
      : emptyCalibration()

    const record: CharacterRecord = {
      name,
      world: raw.basic.world_name,
      image: raw.basic.character_image,
      fetchedAt: now,
      dataStamp: { hash, since: same?.since ?? now },
      presetNo: raw.presetNo,
      sources,
      familiars: raw.familiars,
      warnings: raw.warnings ?? [],
      items: merged.items,
      worn: merged.worn,
      presetMaps: merged.presetMaps,
      // 三組 SET 跟著快照走。
      //   官方資料沒變（回到同一份快照）→ 三組都原封不動，連 SET1 也是：身上沒變，
      //     沒有理由把玩家剛排好的東西洗掉
      //   多了一份新快照 → SET1 是新的身上；SET2／3 從上一份複製過來當起點
      //   第一次同步 → 三組都從身上開始。空的 SET 等於裸體，整欄 −98% 沒有人想看
      sets: {
        set1:
          previous && same ? pruneSlotMap(previous.sets.set1, merged.items) : { ...merged.worn },
        set2: previous ? pruneSlotMap(previous.sets.set2, merged.items) : { ...merged.worn },
        set3: previous ? pruneSlotMap(previous.sets.set3, merged.items) : { ...merged.worn },
      },
      famSets: {
        set1: previous && same ? pruneSlotMap(previous.famSets.set1, famItems) : { ...fam.worn },
        set2: previous ? pruneSlotMap(previous.famSets.set2, famItems) : { ...fam.worn },
        set3: previous ? pruneSlotMap(previous.famSets.set3, famItems) : { ...fam.worn },
      },
      madeFamiliars: previous?.madeFamiliars ?? [],
      petSets: {
        set1: previous && same ? pruneSlotMap(previous.petSets.set1, petItems) : { ...pets.worn },
        set2: previous ? pruneSlotMap(previous.petSets.set2, petItems) : { ...pets.worn },
        set3: previous ? pruneSlotMap(previous.petSets.set3, petItems) : { ...pets.worn },
      },
      madePets: previous?.madePets ?? [],
      ...mergeSouls(
        previous?.souls ?? [],
        previous?.soulId ?? '',
        soulFromWeapon(wornWeapon(merged.items, merged.worn)),
      ),
      calibration,
      snapshots,
      snapshotId,
    }

    characters.value = { ...characters.value, [name]: record }
    rawResponses.value = {
      ...rawResponses.value,
      [name]: { fetchedAt: record.fetchedAt, responses: raw.responses ?? {} },
    }
    activeName.value = name
    return name
  }

  // ── 快照 ──

  function selectSnapshot(id: string): void {
    const record = active.value
    if (!record || id === record.snapshotId) return
    const next = switchSnapshot(record, id)
    if (next === record) return
    characters.value = { ...characters.value, [record.name]: next }
    // 原始回應是上一份的，留著會誤導
    const rest = { ...rawResponses.value }
    delete rest[record.name]
    rawResponses.value = rest
  }

  function renameSnapshot(id: string, label: string): void {
    const entry = active.value?.snapshots.find((item) => item.id === id)
    if (entry) entry.label = label.trim()
  }

  function removeSnapshot(id: string): void {
    const record = active.value
    if (!record) return
    characters.value = { ...characters.value, [record.name]: dropSnapshot(record, id) }
  }

  function setActive(name: string): void {
    if (!characters.value[name] || name === activeName.value) return
    activeName.value = name
  }

  /**
   * 匯入別人匯出的角色。同名的整隻換掉 —— 要不要蓋由畫面先問過。
   * 回傳匯入的角色名稱。
   */
  function importCharacters(
    records: readonly CharacterRecord[],
    /** 同名的怎麼辦：merge＝併成多幾份快照（自己的不動）；replace＝整隻換掉 */
    onClash: 'merge' | 'replace' = 'merge',
  ): string[] {
    const next = { ...characters.value }
    const names: string[] = []
    for (const record of records) {
      const incoming = normalizeRecord(record)
      const mine = next[record.name]
      next[record.name] = mine && onClash === 'merge' ? mergeCharacter(mine, incoming) : incoming
      names.push(record.name)
    }
    characters.value = next
    if (!activeName.value && names.length) activeName.value = names[0]
    return names
  }

  function removeCharacter(name: string): void {
    const next = { ...characters.value }
    delete next[name]
    characters.value = next
    if (activeName.value === name) activeName.value = Object.keys(next)[0] ?? ''
  }

  // ── SET ──

  function equip(setId: SetId, slot: string, itemId: string): void {
    const record = active.value
    if (!record) return
    record.sets[setId] = assignSlot(record.sets[setId], slot, itemId, record.items)
  }

  function unequip(setId: SetId, slot: string): void {
    const record = active.value
    if (!record) return
    const map = { ...record.sets[setId] }
    delete map[slot]
    record.sets[setId] = map
  }

  /** source：'worn' 是身上那一組，數字是遊戲的 preset */
  function loadSet(setId: SetId, source: 'worn' | 1 | 2 | 3): void {
    const record = active.value
    if (!record) return
    // 「載入身上的」連萌獸一起；遊戲的裝備 preset 不管萌獸，所以載入 P2／P3 不動萌獸
    if (source === 'worn') {
      record.famSets[setId] = { ...syncedFamiliars(record.familiars).worn }
      record.petSets[setId] = { ...syncedPets(record.sources.pets).worn }
    }
    record.sets[setId] =
      source === 'worn'
        ? { ...record.worn }
        : presetLoadout(
            record.worn,
            record.presetMaps[record.presetNo] ?? {},
            record.presetMaps[source] ?? {},
          )
  }

  /** 整組換掉（規劃頁「載入 SET」）。萌獸、寵物不動 */
  function replaceSet(setId: SetId, map: SlotMap): void {
    const record = active.value
    if (!record) return
    record.sets[setId] = { ...map }
  }

  function clearSet(setId: SetId): void {
    const record = active.value
    if (!record) return
    record.sets[setId] = {}
    record.famSets[setId] = {}
    record.petSets[setId] = {}
  }

  // ── 萌獸 ──

  /** 這隻角色所有的萌獸道具：同步來的（鎖住）＋自己做的 */
  const familiarItems = computed<FamiliarItem[]>(() => {
    const record = active.value
    return record ? [...syncedFamiliars(record.familiars).items, ...record.madeFamiliars] : []
  })
  const familiarWorn = computed<SlotMap>(() => syncedFamiliars(active.value?.familiars).worn)
  const familiarVipOpen = computed(() => syncedFamiliars(active.value?.familiars).vipOpen)

  function familiarMapFor(column: 'worn' | SetId): SlotMap {
    return column === 'worn' ? familiarWorn.value : (active.value?.famSets[column] ?? {})
  }

  function equipFamiliar(setId: SetId, slot: string, id: string): void {
    const record = active.value
    if (record) record.famSets[setId] = assignSlot(record.famSets[setId], slot, id)
  }

  function unequipFamiliar(setId: SetId, slot: string): void {
    const record = active.value
    if (!record) return
    const map = { ...record.famSets[setId] }
    delete map[slot]
    record.famSets[setId] = map
  }

  /** 複製一隻來改（source 不給就是做一隻空的） */
  function addFamiliar(sourceId?: string): FamiliarItem | null {
    const record = active.value
    if (!record) return null
    const source = familiarItems.value.find((item) => item.id === sourceId)
    const made = source ? duplicateFamiliar(source) : blankFamiliar()
    record.madeFamiliars = [...record.madeFamiliars, made]
    return made
  }

  function updateFamiliar(item: FamiliarItem): void {
    const record = active.value
    if (!record || item.locked) return
    const index = record.madeFamiliars.findIndex((entry) => entry.id === item.id)
    if (index >= 0) record.madeFamiliars[index] = item
  }

  function removeFamiliar(id: string): void {
    const record = active.value
    if (!record || !record.madeFamiliars.some((item) => item.id === id)) return
    record.madeFamiliars = record.madeFamiliars.filter((item) => item.id !== id)
    const alive = familiarItems.value as unknown as AppItem[]
    for (const setId of SET_IDS) {
      record.famSets[setId] = pruneSlotMap(record.famSets[setId], alive)
    }
  }

  // ── 物品欄 ──

  function duplicate(itemId: string): AppItem | null {
    const record = active.value
    const source = record?.items.find((item) => item.id === itemId)
    if (!record || !source) return null
    const copy = duplicateItem(source)
    record.items = [...record.items, copy]
    return copy
  }

  /**
   * 別隻角色的道具：每隻同步過的角色現在身上穿的那一套。
   * 只能看、不能直接引用（那是別人的存檔）—— 要用就複製一份過來。
   */
  const otherCharacterItems = computed(() => {
    const out: Array<{ owner: string; item: AppItem }> = []
    for (const [name, record] of Object.entries(characters.value)) {
      if (name === activeName.value) continue
      const wornIds = new Set(Object.values(record.worn))
      for (const item of record.items) {
        if (wornIds.has(item.id) || item.kind === 'made') out.push({ owner: name, item })
      }
    }
    return out
  })

  /** 把別隻角色的一件道具複製進自己的物品欄 */
  function adoptItem(owner: string, itemId: string): AppItem | null {
    const record = active.value
    const source = characters.value[owner]?.items.find((item) => item.id === itemId)
    if (!record || !source || owner === record.name) return null
    const copy = duplicateItem(source, Date.now(), owner)
    record.items = [...record.items, copy]
    return copy
  }

  function removeItem(itemId: string): void {
    const record = active.value
    const target = record?.items.find((item) => item.id === itemId)
    if (!record || !target || target.locked) return
    record.items = record.items.filter((item) => item.id !== itemId)
    for (const setId of SET_IDS) record.sets[setId] = pruneSlotMap(record.sets[setId], record.items)
  }

  let madeCounter = 0

  /**
   * 製作台存檔：有 id 就是改那一件，沒有就是多一件。
   * 鎖定的道具不會走到這裡（製作台會把它當成新的一件存）。
   */
  // ── 稱號：每組 SET 各一個，候選是每隻同步過的角色身上那個 ──

  /** 所有看得到的稱號（同一個名字只列一次） */
  const titleChoices = computed(() => {
    const seen = new Set<string>()
    const out: Array<{ owner: string; title: NonNullable<CharacterRecord['sources']['title']> }> =
      []
    const own = active.value
    const order = own ? [own, ...Object.values(characters.value).filter((c) => c !== own)] : []
    for (const record of order) {
      const title = record.sources.title
      if (!title?.title_name || seen.has(title.title_name)) continue
      seen.add(title.title_name)
      out.push({ owner: record.name, title })
    }
    return out
  })

  /** 這一組戴的稱號；undefined＝跟身上一樣 */
  function titleFor(setId: SetId | 'worn') {
    const record = active.value
    if (!record) return null
    if (setId === 'worn') return record.sources.title ?? null
    const owner = record.titleSets?.[setId]
    if (owner === undefined) return record.sources.title ?? null
    if (owner === '') return null
    return characters.value[owner]?.sources.title ?? null
  }

  function setTitle(setId: SetId, owner: string | undefined): void {
    const record = active.value
    if (!record) return
    const next = { ...(record.titleSets ?? {}) }
    if (owner === undefined) delete next[setId]
    else next[setId] = owner
    record.titleSets = next
  }

  /** 這個名字的道具是不是被標成活動裝（不可改造） */
  function isEventName(name: string): boolean {
    return active.value?.eventNames?.includes(name) ?? false
  }

  function toggleEventLock(itemId: string): void {
    const record = active.value
    const name = record?.items.find((item) => item.id === itemId)?.api.item_name
    if (!record || !name) return
    const names = new Set(record.eventNames ?? [])
    if (names.has(name)) names.delete(name)
    else names.add(name)
    record.eventNames = [...names]
  }

  function upsertMade(
    itemId: string | null,
    api: AppItem['api'],
    recipe: AppItem['recipe'],
    price: AppItem['price'],
  ): string | null {
    const record = active.value
    if (!record) return null
    const existing = itemId ? record.items.find((item) => item.id === itemId) : undefined
    if (existing && !existing.locked) {
      existing.api = api
      existing.recipe = recipe
      existing.price = price
      // 遊戲另外兩組 preset 來的道具一旦改過，就是玩家自己的了
      existing.kind = 'made'
      existing.preset = undefined
      return existing.id
    }
    madeCounter += 1
    const id = `made:${Date.now().toString(36)}${madeCounter.toString(36)}`
    record.items = [...record.items, { id, kind: 'made', locked: false, api, recipe, price }]
    return id
  }

  function setPrice(itemId: string, price: AppItem['price']): void {
    const target = active.value?.items.find((item) => item.id === itemId)
    if (target) target.price = price
  }

  /** 某一欄實際穿的裝備（給戰鬥力模型用） */
  // ── 寵物與寵物裝備 ──

  /** 這隻角色的寵物道具：同步來的（鎖住）＋複製來的 */
  const petItems = computed<PetItem[]>(() => {
    const record = active.value
    return record ? [...syncedPets(record.sources.pets).items, ...record.madePets] : []
  })
  const petWorn = computed<SlotMap>(() => syncedPets(active.value?.sources.pets).worn)

  /** 別隻角色的寵物與寵物裝備 —— 只能看，要用就複製一份 */
  const otherPetItems = computed(() => {
    const out: Array<{ owner: string; item: PetItem }> = []
    for (const [name, record] of Object.entries(characters.value)) {
      if (name === activeName.value) continue
      const own = [...syncedPets(record.sources.pets).items, ...(record.madePets ?? [])]
      for (const item of own) out.push({ owner: name, item })
    }
    return out
  })

  function petMapFor(column: 'worn' | SetId): SlotMap {
    return column === 'worn' ? petWorn.value : (active.value?.petSets[column] ?? {})
  }

  function equipPet(setId: SetId, slot: string, id: string): void {
    const record = active.value
    const item = petItems.value.find((entry) => entry.id === id)
    if (!record || !item || item.kind !== petSlotKind(slot)) return
    record.petSets[setId] = assignSlot(record.petSets[setId], slot, id)
  }

  function unequipPet(setId: SetId, slot: string): void {
    const record = active.value
    if (!record) return
    const map = { ...record.petSets[setId] }
    delete map[slot]
    record.petSets[setId] = map
  }

  /** 複製一份進自己的清單。owner 有給＝從別隻角色拿 */
  function copyPet(id: string, owner?: string): PetItem | null {
    const record = active.value
    if (!record) return null
    const pool = owner
      ? otherPetItems.value.filter((entry) => entry.owner === owner).map((entry) => entry.item)
      : petItems.value
    const source = pool.find((item) => item.id === id)
    if (!source) return null
    const copy = duplicatePet(source, owner)
    record.madePets = [...record.madePets, copy]
    return copy
  }

  function updatePet(item: PetItem): void {
    const record = active.value
    if (!record || item.locked) return
    const index = record.madePets.findIndex((entry) => entry.id === item.id)
    if (index >= 0) record.madePets[index] = item
  }

  function removePet(id: string): void {
    const record = active.value
    if (!record || !record.madePets.some((item) => item.id === id)) return
    record.madePets = record.madePets.filter((item) => item.id !== id)
    const alive = petItems.value as unknown as AppItem[]
    for (const setId of SET_IDS) record.petSets[setId] = pruneSlotMap(record.petSets[setId], alive)
  }

  // ── 靈魂武器 ──

  function selectSoul(id: string): void {
    const record = active.value
    if (record?.souls.some((soul) => soul.id === id)) record.soulId = id
  }

  /** 新增或更新一件自己做的靈魂。帶鎖的那件不能改 —— 要改就另存一件 */
  function upsertSoul(soul: SoulItem): void {
    const record = active.value
    if (!record || soul.locked) return
    const index = record.souls.findIndex((entry) => entry.id === soul.id)
    if (index >= 0) record.souls[index] = soul
    else record.souls.push(soul)
  }

  function removeSoul(id: string): void {
    const record = active.value
    if (!record) return
    const target = record.souls.find((soul) => soul.id === id)
    if (!target || target.locked) return
    record.souls = record.souls.filter((soul) => soul.id !== id)
    if (record.soulId === id) record.soulId = record.souls[0]?.id ?? ''
  }

  function equipmentFor(column: 'worn' | SetId) {
    const record = active.value
    if (!record) return []
    return equipmentOf(column === 'worn' ? record.worn : record.sets[column], record.items)
  }

  return {
    characters,
    activeName,
    active,
    names,
    lastError,
    rawResponses,
    applySync,
    setActive,
    importCharacters,
    removeCharacter,
    selectSnapshot,
    renameSnapshot,
    removeSnapshot,
    equip,
    unequip,
    loadSet,
    clearSet,
    duplicate,
    otherCharacterItems,
    adoptItem,
    removeItem,
    upsertMade,
    isEventName,
    toggleEventLock,
    replaceSet,
    titleChoices,
    titleFor,
    setTitle,
    setPrice,
    familiarItems,
    familiarWorn,
    familiarVipOpen,
    familiarMapFor,
    equipFamiliar,
    unequipFamiliar,
    addFamiliar,
    updateFamiliar,
    removeFamiliar,
    petItems,
    petWorn,
    otherPetItems,
    petMapFor,
    equipPet,
    unequipPet,
    copyPet,
    updatePet,
    removePet,
    selectSoul,
    upsertSoul,
    removeSoul,
    equipmentFor,
  }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useGameStore, import.meta.hot))
}
