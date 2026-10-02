<script setup lang="ts">
// ④ 規劃：在預算裡，先換哪件、錢用完在哪、第幾個月做完。
//
// 候選有兩種：
//   1. 物品欄裡**有價**的道具（自製期望、或填了市價）。每件預設取兩個價裡便宜的。
//   2. **升級階段** —— 身上每一件往上還能走到哪（潛能檔 × 附加檔 × 星數 × 強化卷）。
//      不等玩家自己做出來，先全部算過，再只留效率前緣（同樣的錢最強、同樣的強度最便宜）。
// 兩種混在一起排，排法見 core/plan.ts。
import { computed, ref, shallowRef, watch, watchEffect } from 'vue'
import { formatPercent, formatPower } from '../core/itemView'
import { assignSlot, itemSignature, type AppItem } from '../core/inventory'
import { groupByMonth, planRoute, type Candidate } from '../core/plan'
import { buildItem, defaultSlot, recipeFromItem } from '../core/recipe'
import { frontierFast, stageCubes, stagesFor, type Stage, type StepKind } from '../core/stages'
import ItemTooltip from '../components/ItemTooltip.vue'
import { HAMMER_ID } from '../core/hammer'
import { localPoint, localViewport } from '../composables/useUiScale'
import type { EquipmentItem } from '@/building/services/nexonApi'
import { slotLabel } from '../core/slots'
import { valuate, type PriceChoice } from '../core/valuation'
import { scoreContextOf } from '../core/targets'
import { useColumns } from '../composables/useColumns'
import { useCraftStore } from '../stores/craft'
import { SET_IDS, useGameStore, type SetId } from '../stores/game'
import { usePriceStore } from '../stores/prices'

const game = useGameStore()
const craft = useCraftStore()
const prices = usePriceStore()
const columns = useColumns()

// ── 輸入（存在這台電腦） ──
const KEY = 'mb2.plan'
interface Saved {
  budget: number
  monthly: number
  months: number
  prefer: Record<string, PriceChoice>
}
function load(): Saved {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Saved> | null
    if (parsed) {
      return {
        budget: Number(parsed.budget) || 0,
        monthly: Number(parsed.monthly) || 0,
        months: Number(parsed.months) || 6,
        prefer: parsed.prefer ?? {},
      }
    }
  } catch {
    // 壞掉就用預設
  }
  return { budget: 3000, monthly: 1000, months: 6, prefer: {} }
}
const input = ref<Saved>(load())
watch(input, (value) => localStorage.setItem(KEY, JSON.stringify(value)), { deep: true })

const record = computed(() => game.active)
const start = computed(() => record.value?.worn ?? {})
const startPower = computed(() => columns.powerOfMap(start.value) ?? 0)
/** 換算分數要知道主屬與攻擊力是哪個字（法師 INT／魔攻） */
const scoreContext = computed(() => scoreContextOf(columns.worn.value?.slots))

const priceSource = {
  scrollMeso: (id: string) => prices.scrollPrice(id).meso,
  cubeTwd: (id: string) => prices.cubeTwd(id),
  cubeUnit: (id: string) => prices.cubeUnit(id),
  hammerMeso: () => prices.mesoPrice(HAMMER_ID, null).meso,
}

const slotOf = (item: AppItem) =>
  item.api.item_equipment_slot || defaultSlot(item.api.item_equipment_part)

/** 規劃時的狀態：物品欄那張「格子 → 道具」的表，再蓋上還沒做出來的升級階段 */
interface PlanState {
  map: Record<string, string>
  overlay: Record<string, EquipmentItem>
}
const powerOfState = (state: PlanState): number | null =>
  Object.keys(state.overlay).length
    ? columns.powerOfOverlay(state.map, state.overlay)
    : columns.powerOfMap(state.map)

// ── 升級階段：身上每一件往上還能走到哪 ──
const stagePrices = {
  cubeUnit: (id: string) => prices.cubeUnit(id),
  scrollMeso: (id: string) => prices.scrollPrice(id).meso,
  baseMeso: (name: string) => prices.basePrice(name).meso,
}

interface StageRow {
  slot: string
  itemName: string
  /** 道具圖示（基底庫 99.3% 有圖）；沒有就只顯示名字 */
  icon?: string
  stage: Stage
  api: EquipmentItem
  gain: number
  perThousand: number | null
}

/**
 * 每一格的效率前緣。
 *
 * 一格會展開幾百個組合，但真正貴的是「算這一階有多強」—— 每算一次就要把整套裝備重算一次
 * 戰鬥力（套裝件數會變，不能只算這一件），全身跑下來要幾秒。所以：
 *   1. frontierFast 先用單軸的實測差值估算來剪枝，只對估出來的前緣精算，而且限量；
 *   2. 整段計算排在**畫面畫出來之後**跑（下面的 watchEffect），開頁不會卡住。
 */
function computeStageRows(): { rows: StageRow[]; unpriced: number; eventLocked: string[] } {
  const current = record.value
  if (!current) return { rows: [], unpriced: 0, eventLocked: [] }
  const rows: StageRow[] = []
  let unpriced = 0
  // 標成「活動裝（不可改造）」的不排階段 —— 那件的每一層都是鎖的，建議玩家去洗它
  // 只是白花力氣。不默默跳過：下面會把跳過了哪幾件列出來。
  const eventLocked: string[] = []
  for (const [slot, itemId] of Object.entries(current.worn)) {
    const item = current.items.find((entry) => entry.id === itemId)
    if (!item) continue
    if (game.isEventName(item.api.item_name)) {
      if (!eventLocked.includes(item.api.item_name)) eventLocked.push(item.api.item_name)
      continue
    }
    const recipe = item.recipe ?? recipeFromItem(item.api)
    const stages = stagesFor(recipe, scoreContext.value, stagePrices)
    if (!stages.length) continue
    const apiOf = new Map<string, EquipmentItem>()
    const apiFor = (stage: Stage): EquipmentItem => {
      const known = apiOf.get(stage.key)
      if (known) return known
      const api = buildItem(stage.recipe, craft.jobCategory, slot)
      apiOf.set(stage.key, api)
      return api
    }
    const out = frontierFast(stages, {
      twdOf: (stage) => stage.twd,
      stepsOf: (stage) => stage.steps,
      powerOf: (stage) => columns.powerOfOverlay(current.worn, { [slot]: apiFor(stage) }),
      base: startPower.value,
    })
    unpriced += out.unpriced.length
    for (const stage of out.kept) {
      const api = apiFor(stage)
      const after = out.exact.get(stage) ?? null
      const gain = after !== null ? after - startPower.value : 0
      if (gain <= 0) continue
      rows.push({
        slot,
        itemName: item.api.item_name,
        icon: item.api.item_icon,
        stage,
        api,
        gain,
        perThousand:
          stage.twd && startPower.value ? (gain / startPower.value / stage.twd) * 1000 : null,
      })
    }
  }
  rows.sort(
    (a, b) =>
      (b.perThousand ?? (b.gain > 0 ? Infinity : -Infinity)) -
      (a.perThousand ?? (a.gain > 0 ? Infinity : -Infinity)),
  )
  return { rows, unpriced, eventLocked }
}

/** 算好的結果；還沒算完時是 null（畫面顯示「計算中」） */
const stageResult = shallowRef<ReturnType<typeof computeStageRows> | null>(null)
const stageRows = computed(() => stageResult.value ?? { rows: [], unpriced: 0, eventLocked: [] })

watchEffect((onCleanup) => {
  // 收集相依：裝備、價格、職業換了就要重算
  void record.value
  void prices.overrides
  void prices.settings
  void scoreContext.value
  stageResult.value = null
  const timer = setTimeout(() => (stageResult.value = computeStageRows()), 0)
  onCleanup(() => clearTimeout(timer))
})

// ── 升級階段的分頁 ──
//
// 一列常常同時動兩軸（「潛能 38 分＋21 星」），所以分頁是**篩選**不是分類：
// 點「星力」就是「有動到星力的都列出來」，不是「只動星力的」。玩家問的是
// 「我這個月要衝星還是洗詞」，兩種都做的那一階兩邊都該看得到。
const STAGE_TABS: ReadonlyArray<{ id: StepKind | 'all'; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'potential', label: '潛能' },
  { id: 'additional', label: '附加' },
  { id: 'star', label: '星力' },
  { id: 'scroll', label: '強化卷' },
  { id: 'flame', label: '星火' },
]
const stageTab = ref<StepKind | 'all'>('all')

const hasKind = (row: StageRow, kind: StepKind) => row.stage.steps.some((s) => s.kind === kind)
const stageCount = (id: StepKind | 'all') =>
  id === 'all'
    ? stageRows.value.rows.length
    : stageRows.value.rows.filter((row) => hasKind(row, id)).length

const shownStages = computed(() =>
  stageTab.value === 'all'
    ? stageRows.value.rows
    : stageRows.value.rows.filter((row) => hasKind(row, stageTab.value as StepKind)),
)

// ── 候選 ──
const rows = computed(() => {
  const current = record.value
  if (!current) return { priced: [], unpriced: 0 }
  const worn = new Set(Object.values(current.worn))
  const priced = []
  let unpriced = 0
  for (const item of current.items) {
    if (worn.has(item.id) || item.locked) continue
    const value = valuate(item, priceSource, scoreContext.value, input.value.prefer[item.id])
    if (value.twd === null) {
      unpriced += 1
      continue
    }
    const slot = slotOf(item)
    const after = columns.powerOfMap(assignSlot(start.value, slot, item.id, current.items))
    const gain = after !== null ? after - startPower.value : 0
    const potential = value.choice === 'self' ? value.self?.potential : null
    priced.push({
      item,
      slot,
      // 內容一模一樣的複製品只留一筆（三份同樣的臉飾列三行、數字全同，那是雜訊）。
      // 指紋是從**道具的內容**算的（名稱＋星數＋總數值＋潛能），所以只要改過其中一份，
      // 它的指紋就不一樣了，自動拆回兩筆 —— 不用去記「這件是複製來的」。
      signature: `${slot}|${itemSignature(item.api)}`,
      copies: 1,
      value,
      gain,
      ratio: startPower.value ? gain / startPower.value : 0,
      cubes: potential
        ? potential.byCube.map((entry) => ({
            name: entry.cube.name,
            count: Math.ceil(entry.mean),
          }))
        : undefined,
      essence: potential?.essence ?? 0,
      weeks: potential?.weeks ?? 0,
      perThousand:
        value.twd && startPower.value ? (gain / startPower.value / value.twd) * 1000 : null,
    })
  }
  // 同指紋的合併，記下有幾份
  const merged: typeof priced = []
  const seen = new Map<string, (typeof priced)[number]>()
  for (const row of priced) {
    const hit = seen.get(row.signature)
    if (hit) {
      hit.copies += 1
      continue
    }
    seen.set(row.signature, row)
    merged.push(row)
  }
  merged.sort(
    (a, b) =>
      (b.perThousand ?? (b.gain > 0 ? Infinity : -Infinity)) -
      (a.perThousand ?? (a.gain > 0 ? Infinity : -Infinity)),
  )
  return { priced: merged, unpriced }
})

/** 候選表一列。從 rows 推回來，欄位一改這裡就跟著變，不用手動同步 */
type CandidateRow = (typeof rows)['value']['priced'][number]

function cyclePrice(itemId: string, value: ReturnType<typeof valuate>): void {
  const both = value.self && value.market !== null
  if (!both) return
  const next: PriceChoice = value.choice === 'self' ? 'market' : 'self'
  input.value = { ...input.value, prefer: { ...input.value.prefer, [itemId]: next } }
}

const choiceLabel = (value: ReturnType<typeof valuate>): string => {
  if (!value.choice) return '—'
  const selfTwd = value.self?.twd ?? null
  if (value.choice === 'self') {
    return value.market !== null && selfTwd !== null && selfTwd <= value.market
      ? '自製 < 市價'
      : '自製期望'
  }
  return selfTwd !== null && value.market !== null && value.market < selfTwd
    ? '市價 < 自製'
    : '市價'
}

// ── 路線 ──
const route = computed(() =>
  planRoute({
    budget: input.value.budget,
    monthly: input.value.monthly,
    months: input.value.months,
    start: { map: start.value, overlay: {} },
    candidates: [
      ...rows.value.priced.map(
        (row): Candidate<PlanState> => ({
          id: row.item.id,
          slot: row.slot,
          name: row.item.api.item_name,
          twd: row.value.twd ?? 0,
          cubes: row.cubes,
          essence: row.essence,
          locks: row.essence ? row.essence / 500 : 0,
          // 換上物品欄裡的道具：改格子，並拿掉這一格原本蓋著的階段
          apply: (state) => ({
            map: assignSlot(state.map, row.slot, row.item.id, record.value?.items),
            overlay: Object.fromEntries(
              Object.entries(state.overlay).filter(([slot]) => slot !== row.slot),
            ),
          }),
        }),
      ),
      ...stageRows.value.rows.map(
        (row): Candidate<PlanState> => ({
          id: `${row.slot}｜${row.stage.key}`,
          slot: row.slot,
          name: `${row.itemName}：${row.stage.steps.map((s) => s.label).join('＋')}`,
          twd: row.stage.twd ?? 0,
          cubes: stageCubes(row.stage),
          essence: row.stage.essence,
          locks: row.stage.essence ? row.stage.essence / 500 : 0,
          // 升級階段還不是真道具，蓋在那一格上算
          apply: (state) => ({
            map: state.map,
            overlay: { ...state.overlay, [row.slot]: row.api },
          }),
        }),
      ),
    ],
    powerOf: powerOfState,
  }),
)

const groups = computed(() => groupByMonth(route.value.steps))

// 「沒排進來」的兩種原因價值差很多：買不起是**有用的資訊**（告訴你錢卡在哪），
// 換上去沒提升則純粹是雜訊（上百筆，而且玩家本來就不會想做）。分開列。
const tooExpensive = computed(() =>
  route.value.skipped.filter((s) => s.reason.includes('存不到')).map((s) => s.candidate.name),
)
const noGain = computed(() => route.value.skipped.filter((s) => !s.reason.includes('存不到')))
const finalPower = computed(() => last(route.value.steps)?.powerAfter ?? route.value.startPower)
/** 整條路線的耗量：哪一種方塊各幾顆、氣息多少 */
const totalCubes = computed(() => {
  const out: Record<string, number> = {}
  for (const step of route.value.steps) {
    for (const c of step.candidate.cubes ?? []) out[c.name] = (out[c.name] ?? 0) + c.count
  }
  return out
})
const totalEssence = computed(() =>
  route.value.steps.reduce((n, step) => n + (step.candidate.essence ?? 0), 0),
)

const loadedNote = ref('')
function loadInto(setId: SetId, map: Record<string, string>): void {
  game.replaceSet(setId, map)
  loadedNote.value = `已載入 ${setId.replace('set', 'SET ')}，到裝備頁比較`
  setTimeout(() => (loadedNote.value = ''), 2500)
}

function tryOn(item: AppItem): void {
  craft.page = 'gear'
  void item
}

/** 階段的花費：只花方塊（方塊沒折台幣）、不到 1 元、或實際金額 —— 三種要分清楚 */
function stageMoney(stage: Stage): string {
  if (stage.twd === null) return '沒有價'
  if (stage.twd > 0) return `NT$ ${stage.twd.toLocaleString()}`
  const onlyCubes = stage.steps.every(
    (step) => step.label.startsWith('潛能') || step.label.startsWith('附加'),
  )
  return onlyCubes ? '只花方塊' : '不到 NT$1'
}

// ── 滑鼠指上去：這一階做出來到底是什麼 ──
//
// 「潛能 18 分＋18 星」對玩家來說看不懂 —— 幾分是我們的內部尺度，他要看的是
// **實際的三條詞與數值**。階段本來就已經把成品做出來了（frontierFast 要拿它算戰鬥力），
// 所以這裡不用重算，直接把那份成品攤開來看。預覽框跟裝備頁共用同一個元件。
/**
 * 預覽框要顯示的東西。**攤平成一個純資料物件**，不留「這是階段還是候選」的分支 ——
 * 兩張表的預覽長一樣，模板裡再去問來源只會多一層 if。
 */
interface Tip {
  api: EquipmentItem
  subtitle: string
  /** 換上去的戰鬥力差（候選可能是 0 或負的） */
  gain: number
  money: string
  /** 這一列能做什麼（右鍵加進物品欄／點名字試穿） */
  note: string
  x: number
  y: number
  flipX: boolean
  flipY: boolean
}

const hover = ref<Tip | null>(null)

/**
 * 跟著滑鼠跑：貼在游標右下，放不下就翻到另一邊。
 *
 * ⚠️ 一定要用 localPoint／localViewport，**不能直接用 event.clientX**：
 * 整個 app 包在一層縮放容器裡，而 position: fixed 在有 transform 的祖先底下是以
 * 那個祖先為基準算的。用原始的 clientX 會整個偏掉（縮放愈大偏愈遠）。
 */
function placeTip(event: MouseEvent): { x: number; y: number; flipX: boolean; flipY: boolean } {
  const width = 270
  // 下方剩這麼多就放得下（框最矮的情況）；不夠就往上翻，實際高度交給 CSS transform
  const minHeight = 150
  const point = localPoint(event)
  const view = localViewport()
  const flipX = point.x + 16 + width > view.width
  const flipY = point.y + 12 + minHeight > view.height
  return { x: point.x + (flipX ? -16 : 16), y: point.y + (flipY ? -12 : 12), flipX, flipY }
}

function onStageHover(row: StageRow, event: MouseEvent): void {
  hover.value = {
    api: row.api,
    subtitle: `${slotLabel(row.slot)} · ${row.stage.steps.map((s) => s.label).join('＋')}`,
    gain: row.gain,
    money: stageMoney(row.stage),
    note: '右鍵加進物品欄',
    ...placeTip(event),
  }
}

/** 候選表的預覽。這裡的成品是物品欄裡真的有的那一件，不是算出來的 */
function onCandidateHover(row: CandidateRow, event: MouseEvent): void {
  hover.value = {
    api: row.item.api,
    subtitle: `${slotLabel(row.slot)} · 物品欄${row.copies > 1 ? `（${row.copies} 份）` : ''}`,
    gain: row.gain,
    money: row.value.twd ? `NT$ ${row.value.twd.toLocaleString()}` : '只花方塊',
    note: '點名字到裝備頁試穿',
    ...placeTip(event),
  }
}

function onTipMove(event: MouseEvent): void {
  if (hover.value) hover.value = { ...hover.value, ...placeTip(event) }
}

/** 右鍵：把這一階做出來的東西丟進物品欄，之後就能拖、能比、能進製作台改 */
const added = ref('')
function addStageToInventory(row: StageRow): void {
  const id = game.upsertMade(null, row.api, row.stage.recipe, undefined)
  if (!id) return
  added.value = `已加入物品欄：${row.itemName}（${row.stage.steps.map((s) => s.label).join('＋')}）`
  setTimeout(() => (added.value = ''), 3000)
}

const last = <T,>(list: readonly T[]): T | undefined => list[list.length - 1]
const monthLabel = (m: number) => (m === 0 ? '現在' : `第 ${m} 個月`)
</script>

<template>
  <div v-if="!record" class="card">
    <p class="empty">還沒同步過角色。先到「同步」頁撈一次資料。</p>
  </div>

  <div v-else class="plan">
    <!-- 左：輸入 -->
    <aside class="card plan-side">
      <h3 class="card-title">預算與收入</h3>
      <p class="hint">一律折台幣（1,000 台幣 : 250 億楓幣）。</p>
      <label class="plan-field">
        <span>現在手上</span>
        <span class="row"
          ><small>NT$</small
          ><input v-model.number="input.budget" class="input num" inputmode="numeric"
        /></span>
      </label>
      <label class="plan-field">
        <span>每月收入</span>
        <span class="row"
          ><small>NT$</small
          ><input v-model.number="input.monthly" class="input num" inputmode="numeric"
        /></span>
      </label>
      <label class="plan-field">
        <span>規劃多久</span>
        <span class="row"
          ><input v-model.number="input.months" class="input num" inputmode="numeric" /><small
            >個月</small
          ></span
        >
      </label>

      <h3 class="card-title plan-sub">方塊怎麼算</h3>
      <p class="hint">
        不用輸入手上有幾顆 —— 方塊多半是活動送的、有期限、不能存。路線只列<b>預計要用幾顆</b>。
      </p>
      <label class="row plan-toggle">
        <input v-model="prices.settings.cubeToTwd" type="checkbox" />
        <span>用商城價折台幣</span>
      </label>
      <p class="hint">打開之後，方塊照你在價目表填的商城單價算進花費與「每千元」。</p>
      <p class="hint">神祕的氣息照遊戲規則固定：每週 2,000＝紅閃 4 次。</p>

      <h3 class="card-title plan-sub">候選從哪來</h3>
      <p class="hint">
        只看物品欄裡<b>有價</b>的道具。每件有三個價（自製期望、親手模擬、市價），預設取自製期望與市價裡便宜的；
        點「用哪個價」可以改。不讀 SET 1→2→3，那三欄沒有順序。
      </p>
      <p v-if="rows.unpriced" class="hint warn-text">
        {{ rows.unpriced }} 件道具還沒定價，沒列進來 →
        到物品欄按右鍵「填市場價」，或在製作台設好潛能。
      </p>
    </aside>

    <div class="plan-main">
      <!-- 候選 -->
      <section class="card">
        <div class="row">
          <h3 class="card-title">候選 {{ rows.priced.length }} 件</h3>
          <span class="hint">跟身上比；照每千元排</span>
        </div>
        <p v-if="!rows.priced.length" class="empty">
          還沒有有價的候選。到製作台做一件（設好潛能就有自製期望），或在物品欄替看到的裝備填市價。
        </p>
        <div v-else class="plan-table">
          <span class="plan-th">部位</span><span class="plan-th">道具</span
          ><span class="plan-th">用哪個價</span> <span class="plan-th num">提升</span
          ><span class="plan-th num">戰鬥力</span> <span class="plan-th num">花費</span
          ><span class="plan-th">方塊</span><span class="plan-th num">每千元</span>
          <template v-for="row in rows.priced" :key="row.item.id">
            <span class="muted">{{ slotLabel(row.slot) }}</span>
            <button
              type="button"
              class="plan-link"
              @click="tryOn(row.item)"
              @mouseenter="onCandidateHover(row, $event)"
              @mousemove="onTipMove"
              @mouseleave="hover = null"
            >
              <img
                v-if="row.item.api.item_icon"
                class="plan-icon"
                :src="row.item.api.item_icon"
                alt=""
              />
              {{ row.item.api.item_name
              }}<small v-if="row.copies > 1" class="muted"> ×{{ row.copies }}</small>
            </button>
            <button
              type="button"
              class="plan-choice"
              :disabled="!(row.value.self && row.value.market !== null)"
              @click="cyclePrice(row.item.id, row.value)"
            >
              {{ choiceLabel(row.value) }}
            </button>
            <span class="num" :class="row.gain > 0 ? 'good' : 'bad'">{{
              formatPercent(row.ratio)
            }}</span>
            <span class="num">
              <template v-if="row.gain === 0">跟身上一樣</template>
              <template v-else
                >{{ row.gain >= 0 ? '+' : '−' }}{{ formatPower(Math.abs(row.gain)) }}</template
              >
            </span>
            <span class="num">{{
              row.value.twd ? `NT$ ${row.value.twd.toLocaleString()}` : '只花方塊'
            }}</span>
            <span class="muted">{{
              row.cubes?.length
                ? row.cubes.map((c) => `${c.name.replace('方塊', '')} ${c.count}`).join('・') +
                  (row.essence ? `・氣息 ${row.essence.toLocaleString()}（${row.weeks} 週）` : '')
                : '—'
            }}</span>
            <span class="num" :class="{ bad: row.gain <= 0 }">{{
              row.gain <= 0
                ? '不划算'
                : row.perThousand === null
                  ? '免錢'
                  : `+${(row.perThousand * 100).toFixed(1)}%`
            }}</span>
          </template>
        </div>
        <p class="hint">
          「每千元」＝每花 1,000 台幣帶來的戰鬥力
          %。第一版花費算潛能（方塊）與卷軸；星力之後才算；星火不算成本。
          方塊沒折台幣時，只花方塊的候選當「免錢」排最前面、但會列出顆數。
        </p>
      </section>

      <!-- 升級階段：身上每一件往上還能走到哪 -->
      <section class="card">
        <div class="row">
          <h3 class="card-title">升級階段 {{ shownStages.length }} 個</h3>
          <span class="hint">
            身上每一件的潛能檔 × 附加檔 × 星數 × 強化卷全部算過，只留效率前緣；照每千元排
          </span>
        </div>
        <div v-if="stageResult" class="row plan-tabs">
          <button
            v-for="tab in STAGE_TABS"
            :key="tab.id"
            type="button"
            class="chip"
            :class="{ on: stageTab === tab.id }"
            @click="stageTab = tab.id"
          >
            {{ tab.label }}<small class="muted">（{{ stageCount(tab.id) }}）</small>
          </button>
        </div>
        <p v-if="!stageResult" class="empty">計算中 —— 每一格的組合都要把整套裝備重算一次。</p>
        <p v-else-if="stageTab === 'flame' && !shownStages.length" class="empty">
          星火還沒有建議 —— 星火的機率庫（哪一條、幾階、多少機率）還沒建起來。
          星火本身不花錢（活動送的），所以它的「成本」是顆數與運氣，跟方塊不一樣，
          要另外一套算法。這一頁先把位置留著。
        </p>
        <p v-else-if="!shownStages.length" class="empty">
          這一類沒有可以再往上的階段，或是材料還沒有價（到「管理 ▸ 價目表」填）。
        </p>
        <div v-else class="plan-table plan-table--stage">
          <span class="plan-th">部位</span><span class="plan-th">這一階做什麼</span>
          <span class="plan-th num">提升</span><span class="plan-th num">戰鬥力</span>
          <span class="plan-th num">花費</span><span class="plan-th">耗量</span>
          <span class="plan-th num">每千元</span>
          <template v-for="row in shownStages.slice(0, 40)" :key="row.slot + row.stage.key">
            <span class="muted">{{ slotLabel(row.slot) }}</span>
            <span
              class="plan-stage-cell"
              @mouseenter="onStageHover(row, $event)"
              @mousemove="onTipMove"
              @mouseleave="hover = null"
              @contextmenu.prevent="addStageToInventory(row)"
            >
              <img v-if="row.icon" class="plan-icon" :src="row.icon" alt="" />
              {{ row.itemName }}
              <small class="muted">{{ row.stage.steps.map((s) => s.label).join('＋') }}</small>
            </span>
            <span class="num good">{{ formatPercent(row.gain / (startPower || 1)) }}</span>
            <span class="num">+{{ formatPower(row.gain) }}</span>
            <span class="num">{{ stageMoney(row.stage) }}</span>
            <span class="muted">{{
              stageCubes(row.stage)
                .map((c) => `${c.name.replace('方塊', '')} ${c.count}`)
                .join('・') +
              (row.stage.essence
                ? `・氣息 ${row.stage.essence.toLocaleString()}（${row.stage.weeks} 週）`
                : '')
            }}</span>
            <span class="num">{{
              row.perThousand === null ? '免錢' : `+${(row.perThousand * 100).toFixed(1)}%`
            }}</span>
          </template>
        </div>
        <p v-if="added" class="hint good">{{ added }}</p>
        <p class="hint">
          在任何一列<b>按右鍵</b>就把它加進物品欄 —— 加進去之後可以拖到格子上比、
          滑過去看實際的三條詞與數值、或送進製作台照著做。
        </p>
        <p class="hint">
          這些是<b>還沒做出來</b>的裝備 ——
          程式先幫你把每一種做法都算過估值，再把「更貴又沒比較強」的
          刷掉。挑定之後到製作台照那一階做。
          <template v-if="stageRows.unpriced"
            >有 {{ stageRows.unpriced }} 個階段因為材料沒有價沒辦法比，到「管理 ▸
            價目表」填完就會出現。</template
          >
        </p>
        <p v-if="stageRows.eventLocked.length" class="hint muted">
          標成<b>活動裝（不可改造）</b>的 {{ stageRows.eventLocked.length }} 件不排階段：{{
            stageRows.eventLocked.join('、')
          }}。要取消標記，到裝備頁對它按右鍵。
        </p>
      </section>

      <!-- 路線 -->
      <section class="card">
        <div class="row">
          <h3 class="card-title">路線</h3>
          <span class="hint"
            >每一步挑「還買得起、每元提升最多」的一件；換上之後其他候選重算（套裝件數會變）</span
          >
          <span class="grow"></span>
          <span v-if="loadedNote" class="tag tag--good">{{ loadedNote }}</span>
        </div>
        <p v-if="!route.steps.length" class="empty">沒有可以排的步驟。</p>
        <div v-for="group in groups" :key="group.month" class="plan-stage">
          <div class="plan-stage-head">
            <b>{{ monthLabel(group.month) }}</b>
            <span class="muted">
              {{
                group.month
                  ? `累計收入 +NT$ ${(group.month * input.monthly).toLocaleString()}`
                  : `手上 NT$ ${input.budget.toLocaleString()}`
              }}
            </span>
          </div>
          <div class="plan-stage-body">
            <div v-for="step in group.steps" :key="step.candidate.id" class="plan-step">
              <span>{{ step.candidate.name }}</span>
              <span class="muted">
                {{ step.candidate.twd ? `NT$ ${step.candidate.twd.toLocaleString()}` : '' }}
                {{
                  (step.candidate.cubes ?? [])
                    .map((c) => `${c.name.replace('方塊', '')} ${c.count}`)
                    .join('・')
                }}
                {{
                  step.candidate.essence ? `・氣息 ${step.candidate.essence.toLocaleString()}` : ''
                }}
              </span>
              <span class="num good">+{{ formatPower(step.gain) }}</span>
            </div>
          </div>
          <div class="plan-stage-foot">
            <span class="num">→ {{ formatPower(last(group.steps)!.powerAfter) }}</span>
            <span class="grow"></span>
            <button
              v-for="id in SET_IDS.filter((s) => s !== 'set1')"
              :key="id"
              type="button"
              class="btn btn--sm"
              :title="
                Object.keys(last(group.steps)!.state.overlay).length
                  ? '升級階段還不是真道具，載入的只有換過的那幾件；階段要到製作台做出來'
                  : ''
              "
              @click="loadInto(id, last(group.steps)!.state.map)"
            >
              載入 {{ id.replace('set', 'SET ') }}
            </button>
          </div>
        </div>
        <div v-if="route.steps.length" class="plan-total">
          <span
            >總花費 <b class="num">NT$ {{ route.spent.toLocaleString() }}</b></span
          >
          <span v-for="(n, name) in totalCubes" :key="name" class="muted"
            >{{ name }} {{ n }} 顆</span
          >
          <span v-if="totalEssence" class="muted"
            >神祕的氣息 {{ totalEssence.toLocaleString() }}（{{
              Math.ceil(totalEssence / 500 / 4)
            }}
            週）</span
          >
          <span>
            戰鬥力 {{ formatPower(route.startPower) }} →
            <b class="num">{{ formatPower(finalPower) }}</b>
            <b class="good">{{
              formatPercent(route.startPower ? finalPower / route.startPower - 1 : 0)
            }}</b>
          </span>
        </div>
        <!-- 沒排進來的分兩種，價值差很多：買不起是資訊，沒提升是雜訊 -->
        <p v-if="tooExpensive.length" class="hint">
          <b>錢不夠、但值得放在心上的 {{ tooExpensive.length }} 個</b>：{{
            tooExpensive.slice(0, 8).join('、')
          }}{{ tooExpensive.length > 8 ? `⋯還有 ${tooExpensive.length - 8} 個` : '' }}
        </p>
        <p v-if="noGain.length" class="hint muted">
          另外 {{ noGain.length }} 個換上去沒有提升，不列出來。
        </p>
      </section>
    </div>

    <!-- 滑鼠預覽：這一件做出來長什麼樣。候選表與升級階段共用，跟裝備頁也是同一個元件 -->
    <ItemTooltip
      v-if="hover"
      :api="hover.api"
      :subtitle="hover.subtitle"
      :x="hover.x"
      :y="hover.y"
      :flip-x="hover.flipX"
      :flip-y="hover.flipY"
    >
      <template #foot>
        <div class="tip-sep-plan"></div>
        <div class="row tip-foot">
          <span class="muted">換上去</span>
          <span class="grow"></span>
          <b v-if="hover.gain === 0" class="num muted">跟身上一樣</b>
          <b v-else class="num" :class="hover.gain > 0 ? 'good' : 'bad'"
            >{{ hover.gain > 0 ? '+' : '−' }}{{ formatPower(Math.abs(hover.gain)) }}　{{
              formatPercent(hover.gain / (startPower || 1))
            }}</b
          >
        </div>
        <div class="row tip-foot">
          <span class="muted">花費</span>
          <span class="grow"></span>
          <span class="num">{{ hover.money }}</span>
        </div>
        <div class="hint tip-foot">{{ hover.note }}</div>
      </template>
    </ItemTooltip>
  </div>
</template>

<style scoped>
.plan {
  display: grid;
  grid-template-columns: 280px minmax(0, 1fr);
  gap: var(--space-5);
  align-items: start;
}

@media (max-width: 900px) {
  .plan {
    grid-template-columns: 1fr;
  }
}

.plan-side {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.plan-sub {
  margin-top: 10px;
}

.plan-field {
  display: grid;
  grid-template-columns: 70px minmax(0, 1fr);
  align-items: center;
  gap: 6px;
}

.plan-field .row {
  gap: 4px;
}

.plan-toggle {
  gap: 6px;
  align-items: center;
}

.plan-main {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
  min-width: 0;
}

.plan-table {
  display: grid;
  grid-template-columns: 70px minmax(0, 1.6fr) 96px 70px 80px 90px 90px 70px;
  gap: 4px 8px;
  align-items: center;
  margin-top: 6px;
  font-size: var(--fs-md);
  overflow-x: auto;
}

.plan-table--stage {
  /* 階段那張表沒有「用哪個價」那一欄 */
  grid-template-columns: 70px minmax(0, 1.9fr) 70px 80px 90px minmax(0, 1fr) 70px;
}

.plan-tabs {
  flex-wrap: wrap;
  margin: 6px 0 4px;
}

.plan-stage-cell {
  cursor: default;
}

.tip-sep-plan {
  height: 1px;
  margin: 7px 0;
  background: rgba(220, 232, 255, 0.18);
}

.tip-foot {
  font-size: var(--fs-sm);
}

.plan-icon {
  width: 18px;
  height: 18px;
  object-fit: contain;
  vertical-align: -4px;
  margin-right: 3px;
}

.plan-th {
  color: var(--muted-color);
  font-size: 11px;
}

.plan-link,
.plan-choice {
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.plan-choice {
  color: var(--accent-color);
  font-size: 11px;
}

.plan-choice:disabled {
  color: var(--muted-color);
  cursor: default;
}

.plan-stage {
  margin-top: 8px;
  padding: 8px 10px;
  border-left: 3px solid var(--accent-color);
  border-radius: var(--radius-sm);
  background: var(--input-bg);
}

.plan-stage-head,
.plan-stage-foot {
  display: flex;
  align-items: center;
  gap: 10px;
}

.plan-stage-body {
  display: grid;
  gap: 2px;
  margin: 4px 0;
}

.plan-step {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto 90px;
  gap: 8px;
}

.plan-total {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 18px;
  margin-top: 10px;
}

.good {
  color: var(--good-color);
}

.bad {
  color: var(--warn-color);
}

.warn-text {
  color: var(--warn-color);
}
</style>
