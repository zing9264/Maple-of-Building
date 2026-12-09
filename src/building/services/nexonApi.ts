// NEXON Open API (MapleStoryTaiwan) client。
//
// 回傳值的性質（實測）：
//   final_stat 等同「遊戲內屬性視窗當下的顯示值」— 寵物、活動 buff、師徒系統
//   的加成都已經含在裡面。因此帶入計算機時，活動/師徒那幾格必須留 0，
//   否則會重複計算。
//
// 只看得到「當下啟用的裝備 preset」：
//   遊戲提供三組裝備 preset（打王/刷怪/…），玩家會臨場切換，而 API 永遠只
//   回傳當下穿在身上的那一組 — 沒有辦法指定要查第 2、3 組。實測同一支角色在
//   兩分鐘內拿到戰鬥力 8757 萬與 3 億 1472 萬，就是因為中途切了 preset。
//   （例外：hyper-stat 端點會一次回傳三組 preset。）
//
//   所以正確的用法是：玩家切到某個 preset → 擷取 → 命名保存成一份快照，
//   每組 preset 各存一份。快照就是這個工具版本的 preset。
//
// API Key 由使用者自行到 https://openapi.nexon.com 申請，存在 localStorage，
// 不隨程式碼發佈。

const BASE = 'https://open.api.nexon.com/maplestorytw/v1'
const KEY_STORAGE = 'mbNexonApiKey'

/** Development phase 限制 5 requests/sec，請求之間至少間隔這麼久 */
const THROTTLE_MS = 220

export function getApiKey(): string {
  return localStorage.getItem(KEY_STORAGE) || ''
}

export function setApiKey(key: string): void {
  const trimmed = key.trim()
  if (trimmed) localStorage.setItem(KEY_STORAGE, trimmed)
  else localStorage.removeItem(KEY_STORAGE)
}

export class NexonApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message)
    this.name = 'NexonApiError'
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const USAGE_KEY = 'mbApiUsageV1'
/** 開發階段金鑰的每日上限 */
export const DAILY_QUOTA = 1000

const today = (): string => {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/**
 * 今天打了幾次（這台機器自己數的）。
 *
 * NEXON 沒有查剩餘額度的端點，只能自己記。同一把 key 在別台機器上用的不會算進來，
 * 所以這是下限不是精確值 —— 但足以讓人在撞到 429 之前有個底。
 */
export function getApiUsageToday(): number {
  try {
    const saved = JSON.parse(localStorage.getItem(USAGE_KEY) ?? 'null') as {
      date?: string
      count?: number
    } | null
    return saved?.date === today() ? Number(saved.count) || 0 : 0
  } catch {
    return 0
  }
}

function countRequest(): void {
  try {
    localStorage.setItem(
      USAGE_KEY,
      JSON.stringify({ date: today(), count: getApiUsageToday() + 1 }),
    )
  } catch {
    // 計數寫不進去不該讓同步失敗
  }
}

interface ErrorBody {
  error?: { name?: string; message?: string }
}

/**
 * 同步進行中時，每個端點的原始回應都留一份在這裡，給偵錯頁看。
 * 我們只取用得到的欄位，其餘都丟掉了 —— 但對不上的時候，答案常常就在被丟掉的那些裡面
 * （靈魂武器的烙印、時裝的能力值都是這樣找到的）。
 */
let recorder: Record<string, unknown> | null = null

async function request<T>(path: string, params: Record<string, string>): Promise<T> {
  const key = getApiKey()
  if (!key) throw new NexonApiError('尚未設定 API Key', 0)

  // 中文角色名需要明確編碼，交給 URLSearchParams 處理。
  const query = new URLSearchParams(params).toString()
  countRequest()
  const response = await fetch(`${BASE}${path}?${query}`, {
    headers: { 'x-nxopen-api-key': key },
  })

  if (!response.ok) {
    let code: string | undefined
    let message = `HTTP ${response.status}`
    try {
      const body = (await response.json()) as ErrorBody
      code = body.error?.name
      if (body.error?.message) message = body.error.message
    } catch {
      // 回應不是 JSON，沿用 HTTP 狀態碼訊息
    }
    throw new NexonApiError(describeError(response.status, code, message), response.status, code)
  }

  const data = (await response.json()) as T
  if (recorder) recorder[path] = data
  return data
}

function describeError(status: number, code: string | undefined, fallback: string): string {
  if (code === 'OPENAPI00004') return '角色名稱格式不正確'
  if (code === 'OPENAPI00006') return '查無此角色，請確認名稱與伺服器'
  if (status === 401 || status === 403) return 'API Key 無效或已失效'
  if (status === 429) return '超過流量限制（開發階段為 5 次/秒、1000 次/日），請稍後再試'
  return fallback
}

// ── 回應型別（只宣告我們會用到的欄位）──────────────────

export interface StatEntry {
  stat_name: string
  stat_value: string
}

export interface CharacterBasic {
  character_name: string
  world_name: string
  character_class: string
  character_level: number
  character_guild_name: string | null
  character_image: string
}

export interface CharacterStat {
  character_class: string
  final_stat: StatEntry[]
  remain_ap: number
}

export interface ItemOption {
  str?: string
  dex?: string
  int?: string
  luk?: string
  max_hp?: string
  max_mp?: string
  attack_power?: string
  magic_power?: string
  armor?: string
  boss_damage?: string
  ignore_monster_armor?: string
  all_stat?: string
  damage?: string
}

export interface EquipmentItem {
  item_equipment_part: string
  item_equipment_slot: string
  item_name: string
  item_base_option: ItemOption
  item_total_option: ItemOption
  item_add_option: ItemOption
  /** 紫：卷軸 */
  item_etc_option: ItemOption
  item_starforce_option: ItemOption
  starforce: string
  /** 道具圖示的 CDN 網址 */
  item_icon?: string
  scroll_upgrade: string
  scroll_upgradeable_count: string
  /**
   * 相對於原始格數的差額，鐵鎚加開過就是負數（實測敲過 3 次的裝備是 -3）。
   * 用來還原「這件裝備原本有幾格」—— 見 core/scrollSlots.ts
   */
  scroll_resilience_count?: string
  cuttable_count: string
  golden_hammer_flag: string
  potential_option_grade: string | null
  potential_option_1: string | null
  potential_option_2: string | null
  potential_option_3: string | null
  additional_potential_option_grade: string | null
  additional_potential_option_1: string | null
  additional_potential_option_2: string | null
  additional_potential_option_3: string | null
  /**
   * 特殊戒指（規範、永續…）的技能等級。有值就代表這是打王掉的特殊戒指 ——
   * 它沒有潛能、沒有卷軸格、不能衝星，要更好的只能再去打王碰運氣。
   */
  special_ring_level?: number
  soul_name: string | null
  soul_option: string | null
  /** 靈魂武器的烙印（「全屬性 +4%」）。跟寶珠效果 soul_option 是兩回事，可以同時存在 */
  soul_weapon_option?: string | null
}

export interface SetEffectTier {
  set_count: number
  set_option: string
}

export interface SetEffectEntry {
  set_name: string
  total_set_count: number
  set_effect_info: SetEffectTier[]
  /** 所有階層（含還沒達成的）。只有文字可信，件數一樣不可信 */
  set_option_full?: SetEffectTier[]
}

export interface PetOption {
  type: string
  value: string
}

/** 寵物與牠身上的寵物裝備。寵物裝備的數值會計入遊戲的「裝備道具」 */
export interface PetInfo {
  name: string
  itemName: string
  /** 寵物本身的圖示網址 */
  icon?: string
  /** 寵物裝備的圖示網址 */
  itemIcon?: string
  options: PetOption[]
  /**
   * 寵物自己的潛能（月光迷你系列：「攻擊Boss時，提升傷害5%。兩個重疊效果 +7%、三個 +8%」）。
   * 遊戲提示框把它列在「現金道具」那一行。舊的同步紀錄沒有這一欄。
   */
  potentials?: PetPotential[]
}

export interface PetPotential {
  /** API 的 potential_type：「BOSS怪物傷害」「無視防禦率」… */
  type: string
  /** 開到第幾階（1~3） */
  step: number
  /** **這一階**的增量（第 2 階給的是 7，不是累計的 12） */
  increase: number
}

/**
 * 0 轉技能（/character/skill?character_skill_grade=0）的一條。
 * 女皇的祝福、P寵套組（滴答滴答童話時間）的數值只有這裡有：它們在遊戲提示框裡併在
 * 「技能」那行，跟著技能被扣掉，但戰鬥力要算 —— 所以得知道各是多少才能加回來。
 */
export interface BeginnerSkill {
  name: string
  level: number
  /** 這一級的效果文字（「攻擊力30、魔力30增加」）；沒學的是空字串 */
  effect: string
}

export interface SymbolItem {
  symbol_name: string
  symbol_level: number
  symbol_str: string
  symbol_dex: string
  symbol_int: string
  symbol_luk: string
  symbol_force: string
}

export interface HyperStatEntry {
  stat_type: string
  stat_point: number | null
  stat_level: number
  stat_increase: string | null
}

export interface HexaStatCore {
  slot_id: string
  main_stat_name: string | null
  sub_stat_name_1: string | null
  sub_stat_name_2: string | null
  main_stat_level: number
  sub_stat_level_1: number
  sub_stat_level_2: number
  stat_grade: number
}

/**
 * 稱號。數值沒有結構化欄位，藏在 title_description 的自由文字裡（一行一條）。
 * 它在 /character/item-equipment 回應的頂層，不用另外打端點。
 */
export interface TitleInfo {
  title_name: string
  title_description: string | null
  title_icon?: string | null
  /** 效果的期限；過期後只剩外觀。沒有期限時是 null */
  date_option_expire: string | null
}

/**
 * 聯盟三項 + 內在潛能，全部只留「一行一個效果」的文字。
 * 分類與解析在 core/baselineExtra.ts —— 這一層只負責把形狀不一的回應攤平。
 */
export interface UnionData {
  /** 隊員效果（進％未套用） */
  raiderStat: string[]
  /** 佔領格效果（進基本數值） */
  occupiedStat: string[]
  /** 聯盟神器 */
  artifactEffects: string[]
  /** 冠軍徽章 */
  championBadge: string[]
}

/** 一次擷取回來的原始資料集合 */
export interface FamiliarOption {
  option_no: number
  option_name: string
  option_value: string
}

/**
 * 一隻萌獸。`option` 裡是**實際生效的數值**，不是詞條表上的滿值 ——
 * 暗黑半人馬在這裡就是魔攻 14%、終傷 20%，跟遊戲畫面一致。
 * 這正是以前要玩家自己抄數字的原因，現在不必了。
 */
export interface FamiliarEntry {
  familiar_name: string
  familiar_nickname: string | null
  familiar_state: string
  familiar_grade: string | null
  familiar_level: number
  option_level: number
  summoned_flag: string
  /** 沒登錄羈絆時是 "not link"，否則是 link slot 的 id */
  slot_id: string
  option: FamiliarOption[]
}

export interface FamiliarLinkSlot {
  slot_id: string
  familiar_name: string | null
  active_flag: string
}

export interface FamiliarData {
  linkSlots: FamiliarLinkSlot[]
  entries: FamiliarEntry[]
}

/** 時裝（現金道具）。大部分只有外觀，少數帶能力值（戒指「攻擊力 5、魔法攻擊力 5」） */
export interface CashItem {
  cash_item_equipment_part: string
  cash_item_equipment_slot: string
  cash_item_name: string
  cash_item_icon: string
  cash_item_option: { option_type: string; option_value: string }[]
  /** 能力值的期限；沒有期限是 null */
  date_option_expire?: string | null
  date_expire?: string | null
}

export interface RawCharacterData {
  ocid: string
  basic: CharacterBasic
  stat: CharacterStat
  equipment: EquipmentItem[]
  setEffects: SetEffectEntry[]
  pets: PetInfo[]
  symbols: SymbolItem[]
  hyperStat: HyperStatEntry[]
  /** 目前套用那一組極限屬性還沒配的點數；API 沒給是 null */
  hyperStatRemain: number | null
  hexaStat: HexaStatCore[]
  familiars: FamiliarData
  union: UnionData
  /** 內在潛能目前套用的那一組，一行一條 */
  ability: string[]
  title: TitleInfo | null
  /** 身上的時裝。跟裝備 preset 無關 —— 換哪一套裝備都是同一批時裝 */
  cashItems: CashItem[]
  /** 0 轉技能；沒撈到是 null（跟「撈到了、什麼都沒學」分開） */
  beginnerSkills: BeginnerSkill[] | null
  /** 遊戲裡目前啟用的裝備 preset（1~3） */
  presetNo: number
  /**
   * 三組裝備 preset 的完整內容。/character/item-equipment 一次全給，不用玩家在遊戲裡切。
   * equipment（身上穿的）就是其中 presetNo 那一組。
   */
  presets: Record<1 | 2 | 3, EquipmentItem[]>
  /**
   * 選配端點失敗時的說明。沒有聯盟的角色打聯盟端點會回錯，
   * 那不該讓整次同步失敗 —— 但也不能安靜地當成 0，所以留下來給畫面顯示。
   */
  warnings: string[]
  /** 每個端點的原始回應（端點路徑 → JSON）。只留在記憶體，不存檔 */
  responses: Record<string, unknown>
}

export interface FetchProgress {
  step: number
  total: number
  label: string
}

// ── 端點 ───────────────────────────────────────────────

export async function fetchOcid(characterName: string): Promise<string> {
  const data = await request<{ ocid: string }>('/id', { character_name: characterName })
  return data.ocid
}

/**
 * 依序擷取一隻角色的全部資料。
 * 請求之間有節流，避免撞上開發階段 5 次/秒的限制。
 */
export async function fetchCharacter(
  characterName: string,
  onProgress?: (progress: FetchProgress) => void,
): Promise<RawCharacterData> {
  const steps = [
    '查詢角色識別碼',
    '基本資訊',
    '綜合能力值',
    '裝備',
    '套裝效果',
    '寵物',
    '符文',
    '極限屬性',
    'HEXA 屬性',
    '萌獸',
    '聯盟戰地攻擊隊',
    '聯盟神器',
    '聯盟冠軍',
    '內在潛能',
    '時裝',
    '0 轉技能',
  ]
  const total = steps.length
  let step = 0
  const advance = () => onProgress?.({ step: ++step, total, label: steps[step - 1] })

  const responses: Record<string, unknown> = {}
  recorder = responses
  try {
    return await fetchAll()
  } finally {
    recorder = null
  }

  async function fetchAll(): Promise<RawCharacterData> {
    advance()
    const ocid = await fetchOcid(characterName)
    const q = { ocid }

    advance()
    const basic = await request<CharacterBasic>('/character/basic', q)
    await sleep(THROTTLE_MS)

    advance()
    const stat = await request<CharacterStat>('/character/stat', q)
    await sleep(THROTTLE_MS)

    advance()
    const equipmentRes = await request<{
      item_equipment: EquipmentItem[]
      title?: TitleInfo | null
      preset_no?: number
      item_equipment_preset_1?: EquipmentItem[]
      item_equipment_preset_2?: EquipmentItem[]
      item_equipment_preset_3?: EquipmentItem[]
      /** 龍魔導士的龍裝：跟 item_equipment 同一個結構，但官方放在另一個欄位 */
      dragon_equipment?: EquipmentItem[]
      /** 機械師的機械裝：同上 */
      mechanic_equipment?: EquipmentItem[]
    }>('/character/item-equipment', q)
    await sleep(THROTTLE_MS)

    advance()
    const setRes = await request<{ set_effect: SetEffectEntry[] }>('/character/set-effect', q)
    await sleep(THROTTLE_MS)

    advance()
    const petRes = await request<Record<string, unknown>>('/character/pet-equipment', q)
    await sleep(THROTTLE_MS)

    advance()
    const symbolRes = await request<{ symbol: SymbolItem[] }>('/character/symbol-equipment', q)
    await sleep(THROTTLE_MS)

    advance()
    const hyperRes = await request<Record<string, unknown>>('/character/hyper-stat', q)
    await sleep(THROTTLE_MS)

    advance()
    const hexaRes = await request<Record<string, unknown>>('/character/hexamatrix-stat', q)
    await sleep(THROTTLE_MS)

    advance()
    const familiarRes = await request<{
      familiar_link_slot?: FamiliarLinkSlot[]
      familiar_info?: FamiliarEntry[]
    }>('/character/familiar', q)
    await sleep(THROTTLE_MS)

    const warnings: string[] = []

    advance()
    const raiderRes = await optional<{
      union_raider_stat?: string[]
      union_occupied_stat?: string[]
    }>('/user/union-raider', q, '聯盟戰地攻擊隊', warnings)
    await sleep(THROTTLE_MS)

    advance()
    const artifactRes = await optional<{ union_artifact_effect?: { name?: string }[] }>(
      '/user/union-artifact',
      q,
      '聯盟神器',
      warnings,
    )
    await sleep(THROTTLE_MS)

    advance()
    const championRes = await optional<{ champion_badge_total_info?: { stat?: string }[] }>(
      '/user/union-champion',
      q,
      '聯盟冠軍',
      warnings,
    )
    await sleep(THROTTLE_MS)

    advance()
    const abilityRes = await optional<{ ability_info?: { ability_value?: string }[] }>(
      '/character/ability',
      q,
      '內在潛能',
      warnings,
    )
    await sleep(THROTTLE_MS)

    advance()
    const cashRes = await optional<CashEquipmentResponse>(
      '/character/cashitem-equipment',
      q,
      '時裝',
      warnings,
    )
    await sleep(THROTTLE_MS)

    advance()
    const skillRes = await optional<{
      character_skill?: {
        skill_name?: string
        skill_level?: number
        skill_effect?: string | null
      }[]
    }>(
      '/character/skill',
      { ...q, character_skill_grade: '0' },
      '0 轉技能（女皇的祝福、P寵套組）',
      warnings,
    )

    return {
      ocid,
      basic,
      stat,
      equipment: wornEquipment(equipmentRes),
      setEffects: setRes.set_effect ?? [],
      pets: normalizePets(petRes),
      symbols: symbolRes.symbol ?? [],
      hyperStat: pickActiveHyperStat(hyperRes),
      hyperStatRemain: activeHyperRemain(hyperRes),
      hexaStat: collectHexaCores(hexaRes),
      familiars: {
        linkSlots: familiarRes.familiar_link_slot ?? [],
        entries: familiarRes.familiar_info ?? [],
      },
      union: {
        raiderStat: raiderRes?.union_raider_stat ?? [],
        occupiedStat: raiderRes?.union_occupied_stat ?? [],
        artifactEffects: (artifactRes?.union_artifact_effect ?? []).map((e) =>
          String(e.name ?? ''),
        ),
        championBadge: (championRes?.champion_badge_total_info ?? []).map((e) =>
          String(e.stat ?? ''),
        ),
      },
      ability: (abilityRes?.ability_info ?? []).map((e) => String(e.ability_value ?? '')),
      title: equipmentRes.title ?? null,
      cashItems: wornCashItems(cashRes),
      beginnerSkills: skillRes
        ? (skillRes.character_skill ?? []).map((entry) => ({
            name: String(entry.skill_name ?? ''),
            level: Number(entry.skill_level) || 0,
            effect: String(entry.skill_effect ?? ''),
          }))
        : null,
      presetNo: Number(equipmentRes.preset_no) || 1,
      presets: {
        1: equipmentRes.item_equipment_preset_1 ?? [],
        2: equipmentRes.item_equipment_preset_2 ?? [],
        3: equipmentRes.item_equipment_preset_3 ?? [],
      },
      warnings,
      responses,
    }
  }
}

/**
 * 身上實際穿著的裝備＝一般裝備 ＋ 龍裝 ＋ 機械裝。
 *
 * 龍魔導士的龍裝與機械師的機械裝是**真的裝備格**（有數值、進戰鬥力），官方只是把它們
 * 放在 /character/item-equipment 的另外兩個欄位。它們不跟著 preset 切換、永遠穿著，
 * 所以直接併進「身上」那一份 —— 併進來之後物品欄、格子、戰鬥力全部自動吃得到，
 * 不用每一層各接一次。格子表上沒有它們的位置，會出現在「時裝・其他」的
 * 「格子上沒有位置的部位」，不會被默默吃掉。
 */
export function wornEquipment(res: {
  item_equipment?: EquipmentItem[]
  dragon_equipment?: EquipmentItem[]
  mechanic_equipment?: EquipmentItem[]
}): EquipmentItem[] {
  return [
    ...(res.item_equipment ?? []),
    ...(res.dragon_equipment ?? []),
    ...(res.mechanic_equipment ?? []),
  ]
}

interface CashEquipmentResponse {
  preset_no?: number
  cash_item_equipment_base?: CashItem[]
  cash_item_equipment_preset_1?: CashItem[]
  cash_item_equipment_preset_2?: CashItem[]
  cash_item_equipment_preset_3?: CashItem[]
}

/**
 * 算能力值的時裝：只看基本欄（cash_item_equipment_base）。
 *
 * 時裝 preset（遊戲裡的「造型預設」）只換外觀，帶能力值的時裝留在基本欄照樣生效。
 * 以前把啟用中的 preset 逐格蓋到基本欄上，結果「午夜墨鏡」這種純外觀的蓋掉了
 * 帶能力值的「究極燃燒王冠」（全屬 +10）：蕾媞實測 INT 少 20、魔攻 少 10，
 * 遊戲提示框「裝備道具」那行正好多這些（2026-12-07，玩家截圖對過）。
 */
export function wornCashItems(res: CashEquipmentResponse | null): CashItem[] {
  return res?.cash_item_equipment_base ?? []
}

/**
 * 選配端點：失敗不該讓整次同步失敗。
 *
 * 沒有聯盟、沒開內在潛能的角色打這些端點會回錯，但裝備與能力值照樣撈得到。
 * 金鑰失效與流量限制不算在內 —— 那兩種是整個同步都會壞，照樣往外丟。
 */
async function optional<T>(
  path: string,
  params: Record<string, string>,
  label: string,
  warnings: string[],
): Promise<T | null> {
  try {
    return await request<T>(path, params)
  } catch (error) {
    if (error instanceof NexonApiError && [401, 403, 429].includes(error.status)) throw error
    warnings.push(`${label}沒撈到（${(error as Error).message}），這一項先當作沒有`)
    return null
  }
}

/**
 * 三隻寵物散在 pet_1_*、pet_2_*、pet_3_* 三組欄位，攤平成陣列。
 * 只留名稱與寵物裝備的數值 —— 寵物裝備計入「裝備道具」，是實測確認過的。
 */
function normalizePets(res: Record<string, unknown>): PetInfo[] {
  const pets: PetInfo[] = []
  for (const index of [1, 2, 3]) {
    const name = res[`pet_${index}_name`]
    if (typeof name !== 'string' || !name) continue
    const equipment = res[`pet_${index}_equipment`] as {
      item_name?: string
      item_icon?: string
      item_option?: { option_type?: string; option_value?: string }[]
    } | null
    pets.push({
      name,
      itemName: equipment?.item_name ?? '',
      // 寵物與寵物裝備各有各的圖，都是 CDN 網址（65 字元），存下來格子才不會只有文字
      icon:
        typeof res[`pet_${index}_icon`] === 'string'
          ? (res[`pet_${index}_icon`] as string)
          : undefined,
      itemIcon: equipment?.item_icon,
      options: (equipment?.item_option ?? []).map((option) => ({
        type: String(option.option_type ?? ''),
        value: String(option.option_value ?? ''),
      })),
      potentials: (
        (res[`pet_${index}_potential`] as
          | {
              potential_step?: string
              potential_type?: string | null
              potential_increase1?: string | null
            }[]
          | null) ?? []
      )
        .filter((entry) => entry.potential_type && Number(entry.potential_step) > 0)
        .map((entry) => ({
          type: String(entry.potential_type),
          step: Number(entry.potential_step) || 0,
          increase: Number(entry.potential_increase1) || 0,
        })),
    })
  }
  return pets
}

/** hyper-stat 回傳三組 preset，取目前套用的那一組 */
function pickActiveHyperStat(res: Record<string, unknown>): HyperStatEntry[] {
  const active = String(res.use_preset_no ?? '1')
  const preset = res[`hyper_stat_preset_${active}`] ?? res.hyper_stat_preset_1
  return Array.isArray(preset) ? (preset as HyperStatEntry[]) : []
}

/** 目前套用那一組極限屬性的剩餘點數（hyper_stat_preset_N_remain_point） */
function activeHyperRemain(res: Record<string, unknown>): number | null {
  const active = String(res.use_preset_no ?? '1')
  const value = Number(res[`hyper_stat_preset_${active}_remain_point`])
  return Number.isFinite(value) && value >= 0 ? value : null
}

/** HEXA 屬性核心分散在 character_hexa_stat_core、_2、_3 三個欄位 */
function collectHexaCores(res: Record<string, unknown>): HexaStatCore[] {
  const keys = [
    'character_hexa_stat_core',
    'character_hexa_stat_core_2',
    'character_hexa_stat_core_3',
  ]
  return keys.flatMap((key) => (Array.isArray(res[key]) ? (res[key] as HexaStatCore[]) : []))
}
