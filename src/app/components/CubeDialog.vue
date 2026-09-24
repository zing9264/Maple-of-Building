<script setup lang="ts">
// 使用方塊：裝備右鍵開啟。兩件事 ——
//   1. 估：洗到目標要幾顆（期望、中位數、最壞 10%），恢復方塊另外算氣息與週數。
//   2. 點：真的抽，閃炫 6 挑 3，套用回裝備；點掉的顆數記進這件的帳（親手模擬的那個價）。
//
// 不做跳框（升階）：一般潛能都是買「指定升級傳說」，附加太貴也是買成品。
// 階級是玩家在製作台設定的，方塊只在既有階級裡重骰。
import { computed, ref, watch } from 'vue'
import type { PotentialRank, PotentialSlot } from '@/building/data/potentials'
import { POTENTIAL_RANKS, hasPotential, potentialLines } from '@/building/data/potentials'
import { subcategoryOf } from '@/building/data/partSubcategory'
import {
  CUBES,
  ESSENCE_PER_LOCK,
  LOCKS_PER_WEEK,
  cubeSetup,
  planCube,
  rollLines,
  targetFor,
  type CubeId,
  type RolledLine,
  type Target,
} from '../core/cube'
import type { AppItem } from '../core/inventory'
import { RANK_LABEL } from '../core/itemView'
import { linePool } from '../core/materials'
import { buildItem, recipeFromItem, type Recipe } from '../core/recipe'
import { useCraftStore } from '../stores/craft'
import { useGameStore, type SetId } from '../stores/game'
import { formatPower } from '../core/itemView'
import { usePriceStore } from '../stores/prices'
import { useColumns } from '../composables/useColumns'

const props = defineProps<{ item: AppItem; setId: SetId }>()
const emit = defineEmits<{ close: [] }>()

const game = useGameStore()
const craft = useCraftStore()
const prices = usePriceStore()
const columns = useColumns()

/** 這件的配方；每用一顆方塊、每換一次詞就寫回物品欄 */
const recipe = ref<Recipe>(
  JSON.parse(JSON.stringify(props.item.recipe ?? recipeFromItem(props.item.api))) as Recipe,
)
const subcategory = computed(() => subcategoryOf(recipe.value.part, recipe.value.name))
const slots = computed<PotentialSlot[]>(() =>
  (['main', 'additional'] as const).filter(
    (slot) => subcategory.value && hasPotential(subcategory.value, slot),
  ),
)
const slot = ref<PotentialSlot>(slots.value[0] ?? 'main')
const pick = computed(() =>
  slot.value === 'main' ? recipe.value.potential : recipe.value.additional,
)

const cubes = computed(() => CUBES.filter((cube) => cube.slot === slot.value))
const cubeId = ref<CubeId>(cubes.value[0]?.id ?? 'hexa')
watch(cubeId, () => {
  singleIndex.value = null
  lockIndex.value = null
})
watch(slot, () => {
  cubeId.value = cubes.value[0]?.id ?? 'hexa'
  targets.value = []
  rolled.value = []
  chosen.value = []
})

const setupFor = (id: CubeId) => {
  const cube = CUBES.find((c) => c.id === id)!
  return pick.value.rank ? cubeSetup(cube, recipe.value, pick.value.rank) : null
}
const setup = computed(() => setupFor(cubeId.value))

// ── 目標 ──

/** 挑的詞：一個目標接受這條、以及同種類更高的 */
const targets = ref<string[]>([])
const statSlots = computed(() => columns.worn.value?.slots ?? null)
const choices = computed(() => {
  if (!statSlots.value || !pick.value.rank) return []
  return linePool(recipe.value, pick.value.rank, slot.value, statSlots.value).rows
})

const toTarget = (text: string): Target => (setup.value ? targetFor(text, setup.value) : [text])

const targetSets = computed(() => targets.value.map(toTarget))

/** 點一下加一條；同一條點三次＝三條 INT 13%。拿掉用 chip 上的 × */
function addTarget(text: string): void {
  if (targets.value.length < 3) targets.value = [...targets.value, text]
}
function removeTarget(index: number): void {
  targets.value = targets.value.filter((_, i) => i !== index)
}
const targetCount = (text: string) => targets.value.filter((t) => t === text).length

// ── 戰鬥力：這組 SET 全身照舊，只換這一件 ──
// 打開時就要看到「換上這件（現在的詞）」之後的戰鬥力；洗的時候每一條候選詞、
// 套用之後的結果都跟它比。

const itemSlot = computed(() => props.item.api.item_equipment_slot || '')
const setPower = computed(() => columns.sets.value[props.setId]?.power ?? null)

/** 這件的這一層換成 lines 之後，這組 SET 的戰鬥力 */
function powerWith(lines: readonly string[]): number | null {
  if (!itemSlot.value) return null
  const r = JSON.parse(JSON.stringify(recipe.value)) as Recipe
  if (slot.value === 'main') r.potential = { ...r.potential, lines: [...lines] }
  else r.additional = { ...r.additional, lines: [...lines] }
  const api = buildItem(r, craft.jobCategory, itemSlot.value)
  return columns.powerIfApi(props.setId, itemSlot.value, api)
}

/**
 * 每一條詞自己的階級（傳說裝的三條可以是「罕見・傳說・傳說」）：
 * 先看整件那一階的詞庫有沒有這條，沒有再看低一階；都查不到就用整件的。
 */
function rankOfLine(text: string): string | null {
  const rank = pick.value.rank
  if (!rank || !subcategory.value) return rank
  const index = POTENTIAL_RANKS.indexOf(rank)
  for (const r of [POTENTIAL_RANKS[index], POTENTIAL_RANKS[index - 1]]) {
    if (!r) continue
    const lines = potentialLines(subcategory.value, recipe.value.level, r, slot.value)
    if (lines.some((line) => line.text === text)) return r
  }
  return rank
}

/** 換上這件（現在的詞）—— 洗之前的基準 */
const basePower = computed(() => powerWith(pick.value.lines))

const pct = (next: number | null, base: number | null): string => {
  if (next === null || !base) return ''
  const ratio = next / base - 1
  if (Math.abs(ratio) < 0.00005) return '±0'
  return `${ratio > 0 ? '+' : '−'}${(Math.abs(ratio) * 100).toFixed(2)}%`
}
const tone = (next: number | null, base: number | null) =>
  next === null || !base || Math.abs(next / base - 1) < 0.00005
    ? 'muted'
    : next > base
      ? 'good'
      : 'bad'

// ── 估 ──

const plans = computed(() =>
  cubes.value.map((cube) => {
    const s = setupFor(cube.id)
    const plan = s
      ? planCube(s, pick.value.lines, targetSets.value, cube.lock ? lockIndex.value : null)
      : null
    const e = plan?.expectation ?? null
    const twd = prices.cubeTwd(cube.id)
    return {
      cube,
      plan,
      e,
      essence: cube.lock && plan?.locked && e ? Math.ceil(e.mean) * ESSENCE_PER_LOCK : 0,
      weeks: cube.lock && plan?.locked && e ? Math.ceil(e.mean / LOCKS_PER_WEEK) : 0,
      twd: twd && e ? Math.round(e.mean * twd) : null,
    }
  }),
)
const plan = computed(() => plans.value.find((p) => p.cube.id === cubeId.value) ?? null)
const fmt = (n: number) => (n >= 100 ? Math.round(n).toLocaleString() : n.toFixed(1))

// ── 點 ──

const rolled = ref<RolledLine[]>([])
/** 閃炫：點的順序＝第 1／2／3 排 */
const chosen = ref<number[]>([])
/** 恢復方塊：鎖住第幾排（null＝不鎖）。一次最多鎖一條 */
const lockIndex = ref<number | null>(null)
/** 還沒寫進帳的顆數（每用一顆就馬上寫，平常是 0） */
const session = ref<Record<string, number>>({})
const sessionEssence = ref(0)

const isHexa = computed(() => setup.value?.cube.positions === 6)
const locking = computed(
  () => !!setup.value?.cube.lock && lockIndex.value !== null && !!pick.value.lines[lockIndex.value],
)

function toggleLock(index: number): void {
  if (rolled.value.length) return
  lockIndex.value = lockIndex.value === index ? null : index
}

// ── 結合方塊：用一顆＝方塊隨機挑一條。玩家看了挑中哪條，決定「重新使用」（再花一顆
// 重新挑）或「洗掉詞條」（重骰挑中的那條，新詞直接蓋上）。想挑中特定一條平均要 3 顆。
const isSingle = computed(() => !!setup.value?.cube.single)
/** 方塊挑中的第幾條；null＝還沒用 */
const singleIndex = ref<number | null>(null)
/** 上一次洗掉的結果（給人看） */
const lastWash = ref<{ index: number; from: string; to: string } | null>(null)

/** 用掉一顆：當下就記進這件的帳 */
function spend(id: string, essence = 0): void {
  session.value = { ...session.value, [id]: (session.value[id] ?? 0) + 1 }
  sessionEssence.value += essence
  openedTotal.value += 1
  persist()
}

/** 用一顆／重新使用：方塊隨機挑一條 */
function pickByCube(): void {
  const s = setup.value
  if (!s) return
  singleIndex.value = Math.floor(Math.random() * s.positions.length)
  spend(s.cube.id)
}

/** 洗掉詞條：重骰挑中的那一條，直接蓋上 */
function washOut(): void {
  const s = setup.value
  const at = singleIndex.value
  if (!s || at === null) return
  const [fresh] = rollLines([s.positions[at]])
  const lines = [...pick.value.lines]
  lastWash.value = { index: at, from: lines[at] ?? '', to: fresh.text }
  lines[at] = fresh.text
  if (slot.value === 'main') recipe.value.potential = { ...recipe.value.potential, lines }
  else recipe.value.additional = { ...recipe.value.additional, lines }
  singleIndex.value = null
  persist()
}

function roll(): void {
  const s = setup.value
  if (!s) return
  if (isSingle.value) {
    pickByCube()
    return
  }
  if (isHexa.value) {
    rolled.value = rollLines(s.positions)
  } else {
    // 鎖住的那排原封不動，其餘各排照自己那一排的機率重骰
    const at = locking.value ? lockIndex.value : null
    const fresh = rollLines(s.positions.filter((_, i) => i !== at))
    rolled.value = s.positions.map((_, i) =>
      i === at
        ? { text: pick.value.lines[i], rank: rankOfLine(pick.value.lines[i]) as PotentialRank }
        : fresh.shift()!,
    )
  }
  chosen.value = []
  spend(s.cube.id, locking.value ? ESSENCE_PER_LOCK : 0)
  // 珍貴附加：洗了就直接蓋掉，不能反悔
  if (!isHexa.value && !s.cube.choose) {
    replaced.value = pick.value.lines.slice()
    takeRight()
  } else {
    replaced.value = null
  }
}

/** 珍貴附加：上一顆蓋掉之前的三條（只給人看，回不去） */
const replaced = ref<string[] | null>(null)
const canChoose = computed(() => isHexa.value || !!setup.value?.cube.choose)

/** 恢復／結合：選左＝保留原本，選右＝換成新洗的（接著可以再洗） */
function keepLeft(): void {
  rolled.value = []
}
function takeRight(): void {
  const lines = rolled.value.map((line) => line.text)
  if (slot.value === 'main') recipe.value.potential = { ...recipe.value.potential, lines }
  else recipe.value.additional = { ...recipe.value.additional, lines }
  rolled.value = []
  singleIndex.value = null
  persist()
}

function choose(index: number): void {
  const at = chosen.value.indexOf(index)
  if (at >= 0) chosen.value = chosen.value.filter((i) => i !== index)
  else if (chosen.value.length < 3) chosen.value = [...chosen.value, index]
}

/** 這一抽套上去之後的三排 */
const result = computed<string[] | null>(() => {
  if (!rolled.value.length || !setup.value) return null
  if (setup.value.cube.positions === 6) {
    return chosen.value.length === 3 ? chosen.value.map((i) => rolled.value[i].text) : null
  }
  return rolled.value.map((line) => line.text)
})

/** 閃炫：已經挑的那幾條（依點的順序） */
const chosenTexts = computed(() => chosen.value.map((i) => rolled.value[i]?.text ?? ''))
const chosenPower = computed(() => powerWith(chosenTexts.value))

/**
 * 每一條候選詞「再挑它」會多多少：跟「目前已挑的幾條」比。
 * 挑了第一條之後，其餘的就是疊在第一條上面的增量 —— 同類詞會互相稀釋，所以要即時重算。
 */
const lineGains = computed(() =>
  rolled.value.map((line, i) => {
    if (setup.value?.cube.positions !== 6 || chosen.value.includes(i) || chosen.value.length >= 3)
      return { next: null as number | null }
    return { next: powerWith([...chosenTexts.value, line.text]) }
  }),
)

/** 套用之後的戰鬥力（跟洗之前比） */
const resultPower = computed(() => (result.value ? powerWith(result.value) : null))

const sessionTotal = computed(() => Object.values(session.value).reduce((s, n) => s + n, 0))

const ledger = computed(() => recipe.value.cubes ?? { spent: {}, essence: 0 })
const spentTotal = computed(
  () => Object.values(ledger.value.spent).reduce((s, n) => s + n, 0) + sessionTotal.value,
)

const note = ref('')
/** 存過一次之後就是改那一件（身上那件另存出來的新道具），再存不會又多一件 */
const savedId = ref<string | null>(props.item.locked ? null : props.item.id)
/** 這次打開視窗總共用了幾顆（寫進帳之後 session 會歸零，這個不會） */
const openedTotal = ref(0)

/** 閃炫：挑好的三條套上去 */
function apply(): void {
  const lines = result.value
  if (!lines) return
  if (slot.value === 'main') recipe.value.potential = { ...recipe.value.potential, lines }
  else recipe.value.additional = { ...recipe.value.additional, lines }
  rolled.value = []
  chosen.value = []
  persist()
}

/**
 * 寫回物品欄 —— 跟遊戲一樣，用掉的方塊、換上的詞當下就生效，不另外按「存回」。
 * 身上那件（帶鎖）第一次會另存成一件新的，之後都改那一件。
 */
function persist(): void {
  const r = recipe.value
  const spent = { ...(r.cubes?.spent ?? {}) }
  for (const [id, n] of Object.entries(session.value)) spent[id] = (spent[id] ?? 0) + n
  const first = plan.value?.e
  r.cubes = {
    spent,
    essence: (r.cubes?.essence ?? 0) + sessionEssence.value,
    estimate:
      r.cubes?.estimate ??
      (first && targets.value.length
        ? {
            cube: cubeId.value,
            mean: first.mean,
            median: first.median,
            p90: first.p90,
            target: targetSets.value,
          }
        : undefined),
  }
  const api = buildItem(r, craft.jobCategory, props.item.api.item_equipment_slot)
  // 同步來的（帶鎖）不能改 —— 另存一件新的
  const firstSave = savedId.value === null
  const id = game.upsertMade(savedId.value, api, r, props.item.price)
  if (id) savedId.value = id
  session.value = {}
  sessionEssence.value = 0
  if (firstSave && props.item.locked)
    note.value = '身上那件不能改，已經另存一件新的到物品欄，之後都改那一件'
}

const cubeName = (id: string) => CUBES.find((c) => c.id === id)?.name ?? id
const RANK_TEXT = (rank: string | null) =>
  rank ? RANK_LABEL[rank as keyof typeof RANK_LABEL] : '未設定'

// ── 版面用的小東西（照定案圖） ──

/** 方塊圖示的三面顏色：頂、左、右（照遊戲道具的主色，自己畫的向量圖） */
const CUBE_COLORS: Record<string, [string, string, string]> = {
  hexa: ['#b58cf0', '#7a4fc8', '#f0c43c'],
  restore: ['#f4e04a', '#c9a92a', '#8ccf5a'],
  combine: ['#f0c43c', '#3f7fd6', '#6aa8f0'],
  additional: ['#f6a8d0', '#d9559a', '#f07ab8'],
  restoreAdditional: ['#f0c43c', '#d93a3a', '#f06a4a'],
}
const cubeColors = (id: string) => CUBE_COLORS[id] ?? ['#aab', '#889', '#99a']

/** 這件總共花掉的方塊 */
const spentRows = computed(() => {
  const merged: Record<string, number> = { ...ledger.value.spent }
  for (const [id, n] of Object.entries(session.value)) merged[id] = (merged[id] ?? 0) + n
  return Object.entries(merged).filter(([, n]) => n > 0)
})
const essenceTotal = computed(() => ledger.value.essence + sessionEssence.value)
const essenceWeeks = computed(() =>
  Math.ceil(essenceTotal.value / ESSENCE_PER_LOCK / LOCKS_PER_WEEK),
)
const budgetRatio = computed(() => {
  const mean = ledger.value.estimate?.mean
  return mean ? spentTotal.value / mean : null
})

/** 閃炫：還沒挑的格子（第 3 條待挑） */
const pendingCount = computed(() => Math.max(0, 3 - chosen.value.length))
/** 恢復／結合：新洗出來的三條戰鬥力（跟左邊原本的比） */
const rightPower = computed(() => (!isHexa.value && result.value ? powerWith(result.value) : null))
</script>

<template>
  <div class="cube-backdrop" @click.self="emit('close')">
    <section class="cube" @click.stop>
      <div class="cube-title">
        <div>
          <h3>使用方塊</h3>
          <p class="hint">
            對做好的裝備按右鍵開啟 —— 跟遊戲一樣，用掉的方塊、換上的詞當下就寫進這件裝備
          </p>
        </div>
        <button type="button" class="btn btn--sm" @click="emit('close')">關閉</button>
      </div>

      <!-- 裝備卡 -->
      <div class="panel cube-item">
        <div class="cube-item-icon">
          <img v-if="recipe.icon" :src="recipe.icon" alt="" />
        </div>
        <div class="cube-item-main">
          <b>{{ recipe.name }}</b>
          <span class="hint">
            現在的{{ slot === 'main' ? '潛能' : '附加潛能' }}（{{ RANK_TEXT(pick.rank) }}）：
            {{ pick.lines.join('　') || '（空）' }}
          </span>
        </div>
        <div class="cube-item-power">
          <span class="hint">{{ setId.replace('set', 'SET ') }} 現在 → 換上這件</span>
          <span>
            <b class="num">{{ formatPower(setPower ?? 0) }}</b> →
            <b class="num">{{ formatPower(basePower ?? 0) }}</b>
            <b class="num" :class="tone(basePower, setPower)">{{ pct(basePower, setPower) }}</b>
          </span>
          <span class="hint">全身照舊、只換這一件；洗出來的每一條都跟它比</span>
        </div>
      </div>

      <p v-if="!slots.length" class="empty">這個部位沒有潛能。</p>
      <p v-else-if="!pick.rank" class="empty">
        這件還沒設定{{ slot === 'main' ? '潛能' : '附加潛能' }}的階級 ——
        方塊只在既有階級裡重骰（不做跳框），先到製作台設定階級。
      </p>

      <div v-else class="cube-cols">
        <!-- 左：拿一顆方塊 -->
        <div class="panel">
          <div class="panel-head">
            <b>拿一顆方塊</b>
            <span class="seg">
              <button
                v-for="s in slots"
                :key="s"
                type="button"
                :class="{ on: slot === s }"
                @click="slot = s"
              >
                {{ s === 'main' ? '潛能' : '附加' }}
              </button>
            </span>
          </div>
          <button
            v-for="entry in plans"
            :key="entry.cube.id"
            type="button"
            class="cube-pick"
            :class="{ on: cubeId === entry.cube.id }"
            @click="((cubeId = entry.cube.id), (rolled = []), (chosen = []))"
          >
            <svg class="cube-svg" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 2 22 7 12 12 2 7Z" :fill="cubeColors(entry.cube.id)[0]" />
              <path d="M2 7 12 12 12 22 2 17Z" :fill="cubeColors(entry.cube.id)[1]" />
              <path d="M22 7 12 12 12 22 22 17Z" :fill="cubeColors(entry.cube.id)[2]" />
            </svg>
            <span class="cube-pick-text">
              <b>{{ entry.cube.name }}</b>
              <small>{{ entry.cube.note }}</small>
            </span>
            <small v-if="targets.length" class="num cube-pick-e">
              {{ entry.e ? `期望 ${fmt(entry.e.mean)}` : '洗不出' }}
            </small>
          </button>

          <div class="sep"></div>
          <div class="sub-head">目標詞（最多 3 條；點一下加一條，同一條可以點好幾次）</div>
          <div class="target-row">
            <span v-for="(text, i) in targets" :key="i" class="stat-chip">
              {{ text }}<small v-if="toTarget(text).length > 1" class="muted">或更好</small>
              <button type="button" class="stat-x" aria-label="拿掉" @click="removeTarget(i)">
                ×
              </button>
            </span>
            <span v-if="!targets.length" class="muted">還沒挑 —— 挑了才算得出要幾顆</span>
          </div>
          <div v-for="row in choices" :key="row.rank" class="mat-lines">
            <span class="mat-rank" :class="`rank-text-${row.rank}`">{{
              RANK_LABEL[row.rank]
            }}</span>
            <button
              v-for="text in row.useful"
              :key="text"
              type="button"
              class="opt"
              :class="{ on: targetCount(text) > 0 }"
              :disabled="targets.length >= 3"
              @click="addTarget(text)"
            >
              {{ text }}<b v-if="targetCount(text) > 1"> ×{{ targetCount(text) }}</b>
            </button>
          </div>

          <div v-if="isHexa" class="sep"></div>
          <template v-if="isHexa">
            <div class="sub-head">閃炫方塊各條的階級機率</div>
            <div class="tier-table">
              <span class="muted">第 1、4 條</span><span>同階 100%</span>
              <span class="muted">第 2、5 條</span><span>同階 20%</span>
              <span class="muted">第 3、6 條</span><span>同階 15%</span>
            </div>
            <p class="hint">第三條出傳說只有 15% —— 市場上「第三條已經洗好」的裝備才值得撿。</p>
          </template>
        </div>

        <!-- 中：洗出來的 -->
        <div class="panel">
          <!-- 閃炫：6 挑 3 -->
          <template v-if="isHexa">
            <div class="panel-head">
              <b>洗出來了，挑三條</b>
              <span class="hint">點的順序就是第 1／2／3 條</span>
              <span class="grow"></span>
              <span class="accent">已挑 {{ chosen.length }} / 3</span>
            </div>
            <div v-if="rolled.length" class="hexa-grid">
              <button
                v-for="(line, i) in rolled"
                :key="i"
                type="button"
                class="line-card"
                :class="{ on: chosen.includes(i) }"
                @click="choose(i)"
              >
                <i class="dot" :class="`dot-${line.rank}`"></i>
                <span class="grow">{{ line.text }}</span>
                <b
                  v-if="!chosen.includes(i) && lineGains[i]?.next != null"
                  class="num gain"
                  :class="tone(lineGains[i].next, chosenPower)"
                  >{{ pct(lineGains[i].next, chosenPower) }}</b
                >
                <span class="badge" :class="{ on: chosen.includes(i) }">{{
                  chosen.includes(i) ? chosen.indexOf(i) + 1 : ''
                }}</span>
              </button>
            </div>
            <p v-else class="empty">
              按下面「用一顆」洗出 6 條。每條右邊會顯示再挑它的戰鬥力變化。
            </p>
          </template>

          <!-- 恢復／結合／附加：左原本、右新洗，選一邊 -->
          <template v-else>
            <div class="panel-head">
              <b>{{ setup?.cube.name }}</b>
              <span class="hint">{{ setup?.cube.note }}</span>
            </div>
            <div class="lr" :class="{ 'lr--single': !canChoose || isSingle }">
              <div class="lr-col" :class="{ picked: !rolled.length }">
                <div class="lr-head">
                  <span>{{
                    isSingle ? '現在' : canChoose ? '原本' : '現在（洗了就直接蓋上）'
                  }}</span>
                  <b class="num">{{ formatPower(basePower ?? 0) }}</b>
                </div>
                <div
                  v-for="(text, i) in pick.lines"
                  :key="i"
                  class="line-card"
                  :class="{ on: isSingle && singleIndex === i }"
                >
                  <i class="dot" :class="`dot-${rankOfLine(text)}`"></i>
                  <span class="grow">{{ text }}</span>
                  <small v-if="isSingle && singleIndex === i" class="accent">方塊挑中這條</small>
                  <button
                    v-if="setup?.cube.lock"
                    type="button"
                    class="lock"
                    :class="{ on: lockIndex === i }"
                    :disabled="!!rolled.length"
                    :title="lockIndex === i ? '解鎖' : '鎖住這條（500 神祕的氣息）'"
                    @click="toggleLock(i)"
                  >
                    <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
                      <rect x="3" y="7" width="10" height="7" rx="1.5" fill="currentColor" />
                      <path
                        :d="lockIndex === i ? 'M5 7V5a3 3 0 0 1 6 0v2' : 'M5 7V5a3 3 0 0 1 6 0'"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.6"
                      />
                    </svg>
                  </button>
                </div>
              </div>
              <div v-if="canChoose && !isSingle" class="lr-col" :class="{ empty: !rolled.length }">
                <div class="lr-head">
                  <span>新洗的</span>
                  <template v-if="rolled.length">
                    <b class="num">{{ formatPower(rightPower ?? 0) }}</b>
                    <b class="num" :class="tone(rightPower, basePower)">{{
                      pct(rightPower, basePower)
                    }}</b>
                  </template>
                </div>
                <template v-if="rolled.length">
                  <div
                    v-for="(line, i) in rolled"
                    :key="i"
                    class="line-card"
                    :class="{
                      locked: (locking && lockIndex === i) || (isSingle && singleIndex !== i),
                      on: isSingle && singleIndex === i,
                    }"
                  >
                    <i class="dot" :class="`dot-${line.rank}`"></i>
                    <span class="grow">{{ line.text }}</span>
                    <small v-if="locking && lockIndex === i" class="muted">鎖住</small>
                  </div>
                </template>
                <p v-else class="hint">按「用一顆」之後，新洗出來的三條在這裡。</p>
              </div>
            </div>
            <p v-if="!canChoose" class="hint">
              <b>珍貴附加不能反悔</b>：按下去新詞直接蓋掉原本的，也不能鎖。
              <template v-if="replaced">上一顆之前是：{{ replaced.join('　') }}。</template>
            </p>
            <p v-if="isSingle" class="hint">
              用一顆，<b>方塊會隨機挑一條</b>（三條各
              1/3）。挑中的不是你要洗的，就「重新使用」再花一顆； 挑對了就「洗掉詞條」——
              只重骰那一條，三條都是同階 15%、掉一階 85%，<b>新詞直接蓋上，不能復原</b>。
              想挑中特定一條平均要 3 顆。
            </p>
            <p v-if="isSingle && lastWash" class="hint">
              上一次：第 {{ lastWash.index + 1 }} 條 {{ lastWash.from }} → <b>{{ lastWash.to }}</b>
            </p>
            <div v-if="isSingle && singleIndex !== null" class="lr-actions">
              <button type="button" class="btn" @click="pickByCube">
                重新使用（再用一顆重新挑）
              </button>
              <button type="button" class="btn btn--primary" @click="washOut">
                洗掉詞條（重骰第 {{ singleIndex + 1 }} 條）
              </button>
            </div>
            <div v-else-if="rolled.length && canChoose" class="lr-actions">
              <button type="button" class="btn" @click="keepLeft">選左（保留原本）</button>
              <button type="button" class="btn btn--primary" @click="takeRight">
                選右（換成新的）
              </button>
            </div>
            <p v-if="setup?.cube.lock" class="hint">
              點詞右邊的鎖可以鎖一條。鎖一次 500 神祕的氣息，每週上限 2000 →
              <b>一週只能鎖 4 次</b>。 所以恢復方塊不是錢的問題，是<b>時間配額</b>的問題。
            </p>
          </template>

          <!-- 花了幾顆＋按鈕 -->
          <div class="spend-bar">
            <svg class="cube-svg" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 2 22 7 12 12 2 7Z" :fill="cubeColors(cubeId)[0]" />
              <path d="M2 7 12 12 12 22 2 17Z" :fill="cubeColors(cubeId)[1]" />
              <path d="M22 7 12 12 12 22 22 17Z" :fill="cubeColors(cubeId)[2]" />
            </svg>
            <span class="muted">這次已經花了</span>
            <b class="spend-n num">{{ openedTotal }}</b>
            <span class="muted">顆</span>
            <span class="grow"></span>
            <button
              type="button"
              class="btn"
              :disabled="isSingle && singleIndex !== null"
              @click="roll"
            >
              {{
                isSingle && singleIndex !== null
                  ? '先選重新使用或洗掉'
                  : rolled.length
                    ? '再洗一次'
                    : `用一顆${setup?.cube.name ?? ''}`
              }}
            </button>
            <button
              v-if="isHexa"
              type="button"
              class="btn btn--primary"
              :disabled="!result"
              @click="apply"
            >
              套用回裝備
            </button>
          </div>

          <!-- 套用之後會變成 -->
          <div v-if="isHexa && rolled.length" class="after">
            <div class="after-head">
              套用之後這件會變成
              <span class="grow"></span>
              <template v-if="result">
                <b class="num">{{ formatPower(resultPower ?? 0) }}</b>
                <b class="num" :class="tone(resultPower, basePower)">{{
                  pct(resultPower, basePower)
                }}</b>
              </template>
            </div>
            <div class="after-lines">
              <span class="muted">{{ pick.lines.join('　') }}</span>
              <span class="muted">→</span>
              <b>{{ chosenTexts.join('　') }}</b>
              <span v-if="pendingCount" class="muted">＋第 {{ chosen.length + 1 }} 條待挑</span>
            </div>
            <p class="hint">
              寫回去的是<b>{{ slot === 'main' ? '潛能' : '附加潛能' }}那一層</b
              >，卷軸、星力、星火原封不動。 左邊的比對表跟戰鬥力差值會跟著重算。
            </p>
          </div>
          <p v-if="note" class="tag tag--good note">{{ note }}</p>
        </div>

        <!-- 右：此裝備消耗方塊 -->
        <div class="panel">
          <div class="panel-head"><b>此裝備消耗方塊</b></div>
          <div class="sub-head">實際已經花掉</div>
          <div class="ledger">
            <template v-for="[id, n] in spentRows" :key="id">
              <span class="ledger-name">
                <svg class="cube-svg cube-svg--sm" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 2 22 7 12 12 2 7Z" :fill="cubeColors(id)[0]" />
                  <path d="M2 7 12 12 12 22 2 17Z" :fill="cubeColors(id)[1]" />
                  <path d="M22 7 12 12 12 22 22 17Z" :fill="cubeColors(id)[2]" />
                </svg>
                {{ cubeName(id).replace('方塊', '') }}
              </span>
              <b class="num warn-num">{{ n }}</b>
            </template>
            <template v-if="essenceTotal">
              <span class="ledger-name">💧 神祕的氣息</span>
              <b class="num warn-num">{{ essenceTotal.toLocaleString() }}</b>
              <span class="ledger-name">跨了</span><b class="num">{{ essenceWeeks }} 週</b>
            </template>
            <span v-if="!spentRows.length" class="muted">還沒點過</span>
          </div>
          <p class="hint">
            這次打開視窗用了 {{ openedTotal }} 顆，之前 {{ spentTotal - openedTotal }} 顆。
            每用一顆就直接記進這件裝備。
          </p>

          <div class="sep"></div>
          <div class="sub-head">當初估的</div>
          <template v-if="ledger.estimate || (targets.length && plan?.e)">
            <div class="ledger">
              <span class="ledger-name">期望值</span>
              <b class="num">{{ fmt((ledger.estimate ?? plan!.e!).mean) }} 顆</b>
              <span class="ledger-name">中位數</span>
              <b class="num">{{ (ledger.estimate ?? plan!.e!).median }} 顆</b>
              <span class="ledger-name">最壞 10%</span>
              <b class="num">{{ (ledger.estimate ?? plan!.e!).p90 }} 顆以上</b>
            </div>
            <div
              v-if="budgetRatio !== null"
              class="budget"
              :class="budgetRatio <= 1 ? 'budget--ok' : 'budget--over'"
            >
              {{ budgetRatio <= 1 ? '還在預算內' : '超過期望了' }} —— 用掉期望的
              <b>{{ Math.round(budgetRatio * 100) }}%</b>
            </div>
            <p v-if="!ledger.estimate" class="hint">
              （這是照左邊目標現在估的；挑好目標後用第一顆方塊時會記下來）
            </p>
            <p v-if="plan?.plan?.locked" class="hint">
              鎖住 {{ plan.plan.locked }}：氣息約 {{ plan.essence.toLocaleString() }}，約
              {{ plan.weeks }} 週。
            </p>
          </template>
          <p v-else class="hint">左邊挑了目標詞才估得出來。</p>
          <p class="hint">
            <b>兩個數字都留，用途不同。</b
            >實際已花是這件的沉沒成本，決定「還要不要繼續洗」跟「賣掉划不划算」； 路線規劃、CP
            值排序、預算分配一律用<b>期望值</b>。
          </p>
        </div>
      </div>

      <p class="hint cube-source">
        機率照<b>台服官方公告</b>（beanfun
        活動頁）：每條詞的佔比、每一排出同階的機率都照官方，每顆方塊各有自己的權重。
        沒算「同類詞最多幾條」的上限，所以顆數會比實際略高（實測約
        3%）。跳框（升階）不做：階級是製作台設定的，方塊只在既有階級裡重骰。
        <template v-if="setup?.missing.length">
          官方有、我們的詞條表還沒有的：{{ setup.missing.join('、') }}。
        </template>
      </p>
    </section>
  </div>
</template>

<style scoped>
.cube-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 32px 16px;
  background: rgba(12, 18, 38, 0.6);
  overflow: auto;
}

.cube {
  width: min(1480px, 100%);
  padding: 16px 18px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: #1b2542;
}

.cube-title {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  margin-bottom: 10px;
}

.cube-title h3 {
  margin: 0;
  font-size: var(--fs-lg);
}

.panel {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  padding: 12px 14px;
  border: 1px solid rgba(220, 232, 255, 0.14);
  border-radius: var(--radius-md);
  background: var(--section-bg);
}

.cube-item {
  flex-direction: row;
  align-items: center;
  gap: 14px;
  margin-bottom: 12px;
}

.cube-item-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: var(--input-bg);
}

.cube-item-icon img {
  max-width: 36px;
  max-height: 36px;
  image-rendering: pixelated;
}

.cube-item-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-width: 0;
}

.cube-item-power {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
}

.cube-cols {
  display: grid;
  grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.8fr) minmax(0, 0.9fr);
  gap: 12px;
  align-items: start;
}

@media (max-width: 1100px) {
  .cube-cols {
    grid-template-columns: 1fr;
  }
}

.panel-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
}

.seg {
  display: inline-flex;
  margin-left: auto;
  padding: 2px;
  border-radius: var(--radius-sm);
  background: var(--input-bg);
}

.seg button {
  padding: 2px 10px;
  border: 0;
  border-radius: 5px;
  background: none;
  color: var(--muted-color);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.seg button.on {
  background: var(--accent-color);
  color: var(--accent-ink);
}

.cube-pick {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: var(--input-bg);
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.cube-pick.on {
  border-color: var(--accent-color);
  background: rgba(127, 183, 236, 0.18);
}

.cube-pick-text {
  display: flex;
  flex-direction: column;
  flex: 1;
}

.cube-pick-text small,
.cube-pick-e {
  color: var(--muted-color);
  font-size: 10px;
}

.cube-svg {
  width: 26px;
  height: 26px;
  flex: none;
}

.cube-svg--sm {
  width: 15px;
  height: 15px;
  vertical-align: -2px;
}

.sep {
  height: 1px;
  margin: 6px 0;
  background: rgba(220, 232, 255, 0.12);
}

.sub-head {
  font-size: 11px;
  color: var(--muted-color);
}

.target-row,
.mat-lines {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}

.mat-rank {
  min-width: 30px;
  font-size: 11px;
}

.stat-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 4px 2px 8px;
  border: 1px solid var(--accent-color);
  border-radius: var(--radius-sm);
  font-size: 11px;
}

.stat-x {
  border: 0;
  background: none;
  color: var(--muted-color);
  cursor: pointer;
}

.opt {
  padding: 3px 8px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: var(--input-bg);
  color: inherit;
  font-size: 11px;
  cursor: pointer;
}

.opt.on {
  border-color: var(--accent-color);
  color: var(--accent-color);
}

.opt:disabled {
  opacity: 0.5;
  cursor: default;
}

.tier-table {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 4px 14px;
  font-size: 11px;
}

.accent {
  color: var(--accent-color);
  font-weight: 700;
}

/* 直的往下排：左欄第 1、2、3 條，右欄第 4、5、6 條 —— 最上面一排是必定同階的 1、4 */
.hexa-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  grid-template-rows: repeat(3, auto);
  grid-auto-flow: column;
  gap: 6px;
}

.line-card {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 36px;
  padding: 6px 10px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: var(--input-bg);
  color: inherit;
  font: inherit;
  text-align: left;
}

button.line-card {
  cursor: pointer;
}

.line-card.on {
  border-color: var(--accent-color);
  background: rgba(127, 183, 236, 0.18);
}

.line-card.locked {
  opacity: 0.6;
}

.dot {
  width: 7px;
  height: 7px;
  flex: none;
  border-radius: 50%;
  background: var(--muted-color);
}

.dot-legendary {
  background: var(--rank-legendary);
}
.dot-unique {
  background: var(--rank-unique);
}
.dot-epic {
  background: var(--rank-epic);
}
.dot-rare {
  background: var(--rank-rare);
}

.gain {
  font-size: 11px;
}

.badge {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  flex: none;
  border: 1px dashed var(--border-color);
  border-radius: 50%;
  font-size: 11px;
  font-weight: 700;
}

.badge.on {
  border: 0;
  background: var(--accent-color);
  color: var(--accent-ink);
}

.lr {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.line-card.pickable {
  cursor: pointer;
}

.lr--single {
  grid-template-columns: 1fr;
}

.lr-col {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.lr-head {
  display: flex;
  align-items: baseline;
  gap: 6px;
  font-size: 11px;
  color: var(--muted-color);
}

.lock {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: 1px dashed var(--border-color);
  border-radius: 50%;
  background: none;
  color: var(--muted-color);
  cursor: pointer;
}

.lock.on {
  border: 0;
  background: var(--warn-color);
  color: #1b2542;
}

.lock:disabled {
  cursor: default;
}

.lr-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.spend-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: rgba(27, 37, 66, 0.7);
}

.spend-n {
  font-size: 18px;
  color: var(--warn-color);
}

.after {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  border: 1px solid rgba(138, 209, 155, 0.35);
  border-radius: var(--radius-sm);
  background: rgba(138, 209, 155, 0.1);
}

.after-head {
  display: flex;
  align-items: baseline;
  gap: 6px;
  color: var(--good-color);
}

.after-lines {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
}

.note {
  align-self: flex-start;
}

.ledger {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 5px 10px;
  font-size: var(--fs-md);
}

.ledger-name {
  color: var(--muted-color);
}

.warn-num {
  color: var(--warn-color);
}

.budget {
  padding: 8px 10px;
  border-radius: var(--radius-sm);
}

.budget--ok {
  border: 1px solid rgba(138, 209, 155, 0.4);
  background: rgba(138, 209, 155, 0.12);
  color: var(--good-color);
}

.budget--over {
  border: 1px solid rgba(226, 176, 106, 0.4);
  background: rgba(226, 176, 106, 0.12);
  color: var(--warn-color);
}

.good {
  color: var(--good-color);
}

.bad {
  color: var(--warn-color);
}

.cube-source {
  margin-top: 12px;
}

.rank-text-legendary {
  color: var(--rank-legendary);
}
.rank-text-unique {
  color: var(--rank-unique);
}
.rank-text-epic {
  color: var(--rank-epic);
}
.rank-text-rare {
  color: var(--rank-rare);
}
</style>
