<script setup lang="ts">
// 規格效率表：放在強度比對底下。玩家自己選基準（INT%、魔攻%…），下面每一種數值
// 都換算成那把尺，決定「這一格該選哪條詞」。照**這一組 SET 全身**算，換了裝數字會跟著變。
import { computed, ref, watch } from 'vue'
import type { NumericOption } from '@/building/core/starforce'
import { BASES, STATS, efficiencyTable, type BaseId, type Probe } from '../core/efficiency'
import { buildItem, type Recipe } from '../core/recipe'
import { useColumns } from '../composables/useColumns'
import { useCraftStore } from '../stores/craft'
import { useGameStore, type SetId } from '../stores/game'

const props = defineProps<{ setId: SetId }>()

const game = useGameStore()
const craft = useCraftStore()
const columns = useColumns()

// ── 設定（基準、每一條的量、BOSS 防禦）存在這台電腦 ──
const KEY = 'mb2.efficiency'
interface Saved {
  base: BaseId
  amounts: Record<string, number>
  bossDefense: number
  open: boolean
}
function load(): Saved {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Saved> | null
    if (parsed) {
      return {
        base: BASES.some((b) => b.id === parsed.base) ? parsed.base! : 'mainPct',
        amounts: parsed.amounts ?? {},
        bossDefense: Number(parsed.bossDefense) || 300,
        open: parsed.open !== false,
      }
    }
  } catch {
    // 壞掉就用預設
  }
  return { base: 'mainPct', amounts: {}, bossDefense: 300, open: true }
}
const saved = ref<Saved>(load())
watch(saved, (value) => localStorage.setItem(KEY, JSON.stringify(value)), { deep: true })

const showHelp = ref(false)
const PROBE_SLOT = '__efficiency_probe'

const slots = computed(() => columns.worn.value?.slots ?? null)
const words = computed(() => {
  const s = slots.value
  return {
    A: s?.attack === 'magicPower' ? '魔法攻擊力' : '物理攻擊力',
    M: (s?.main ?? 'str').toUpperCase(),
  }
})
const ignoreDefense = computed(() => {
  const entry = game.active?.sources.stat.find((s) => s.stat_name === '無視防禦率')
  return (Number(entry?.stat_value) || 0) / 100
})

/** 一件看不見的「探針」道具：只帶要量的那幾條詞或固定值，放進一個空的格子 */
function powerOf(probe: Probe): number | null {
  const s = slots.value
  if (!s) return null
  const base: NumericOption = {}
  const add = (key: keyof NumericOption, n: number) => (base[key] = (base[key] ?? 0) + n)
  if (probe.main) add(s.main as keyof NumericOption, probe.main)
  if (probe.sub) add(s.sub as keyof NumericOption, probe.sub)
  if (probe.attack) add(s.attack === 'magicPower' ? 'magicPower' : 'attackPower', probe.attack)
  if (probe.allFlat) for (const k of ['str', 'dex', 'int', 'luk'] as const) add(k, probe.allFlat)
  const recipe: Recipe = {
    name: '規格效率探針',
    part: '口袋道具',
    level: 0,
    base,
    scroll: { used: 0, total: 0, stats: {} },
    star: { count: 0, fixed: null },
    flame: { lines: [], manual: null, bossReward: false },
    potential: { rank: 'legendary', lines: probe.lines ?? [] },
    additional: { rank: null, lines: [] },
  }
  const api = buildItem(recipe, craft.jobCategory, PROBE_SLOT)
  return columns.powerIfApi(props.setId, PROBE_SLOT, api)
}

const rows = computed(() =>
  slots.value
    ? efficiencyTable(
        {
          powerOf,
          attackWord: words.value.A,
          mainWord: words.value.M,
          ignoreDefense: ignoreDefense.value,
          bossDefense: saved.value.bossDefense / 100,
        },
        saved.value.base,
        saved.value.amounts,
      )
    : null,
)

const baseLabel = computed(() => BASES.find((b) => b.id === saved.value.base)!.label(words.value))
/** 長條照同一把尺：最大那條＝滿格，彼此才比得出長短 */
const maxValue = computed(() =>
  Math.max(1e-9, ...(rows.value ?? []).map((r) => (r.value !== null ? Math.abs(r.value) : 0))),
)

function setAmount(id: string, text: string): void {
  const n = Number(text)
  const amounts = { ...saved.value.amounts }
  if (!(n > 0) || n === STATS.find((s) => s.id === id)?.amount) delete amounts[id]
  else amounts[id] = n
  saved.value = { ...saved.value, amounts }
}

const show = (v: number | null) =>
  v === null || !Number.isFinite(v)
    ? '—'
    : Math.abs(v) >= 100
      ? v.toFixed(0)
      : Math.abs(v) >= 10
        ? v.toFixed(1)
        : v.toFixed(2)
const fill = (v: number | null) =>
  v === null || !Number.isFinite(v) ? 0 : Math.max(2, (Math.abs(v) / maxValue.value) * 100)
</script>

<template>
  <section class="card eff">
    <div class="eff-head">
      <h3 class="card-title">規格效率表</h3>
      <button type="button" class="eff-help" aria-label="這是什麼" @click="showHelp = !showHelp">
        ?
      </button>
      <span class="grow"></span>
      <button
        type="button"
        class="eff-toggle"
        :aria-label="saved.open ? '收起' : '展開'"
        @click="saved.open = !saved.open"
      >
        {{ saved.open ? '︿' : '﹀' }}
      </button>
    </div>
    <p v-if="showHelp" class="hint">
      選一個基準，下面每一種數值都換算成它 —— 決定某一格該洗哪條詞。照<b
        >{{ setId.replace('set', 'SET ') }} 全身</b
      >實際算戰鬥力，換了裝數字就跟著變。「每多少」可以改成你那一格洗得出來的數字（例如 13% 或
      10%）。無視防禦不在戰鬥力公式裡，那一條用打 BOSS 的實際傷害換算。
    </p>

    <template v-if="saved.open">
      <div class="eff-base">
        <span class="hint">基準</span>
        <button
          v-for="b in BASES"
          :key="b.id"
          type="button"
          class="chip"
          :class="{ on: saved.base === b.id }"
          @click="saved.base = b.id"
        >
          {{ b.label(words) }}
        </button>
      </div>

      <p v-if="!rows" class="empty">認不得這個職業，算不出來。</p>
      <div v-else class="eff-list">
        <div v-for="row in rows" :key="row.id" class="eff-row" :title="row.note ?? ''">
          <span class="eff-label">
            每
            <input
              class="eff-amount num"
              inputmode="decimal"
              :value="row.amount"
              @change="setAmount(row.id, ($event.target as HTMLInputElement).value)"
            />{{ row.unit }}
            {{ row.label.replace(/^每 [\d.]+%? /, '') }}
          </span>
          <span class="eff-track">
            <span class="eff-fill" :style="{ width: `${fill(row.value)}%` }"></span>
          </span>
          <b class="num eff-value">{{ show(row.value) }}</b>
          <span class="muted eff-unit">{{ baseLabel }}</span>
          <small v-if="row.note" class="eff-note">{{ row.note }}</small>
        </div>
      </div>

      <label class="row eff-def">
        <span class="hint">BOSS 防禦率</span>
        <input v-model.number="saved.bossDefense" class="input num" inputmode="numeric" />
        <span class="hint"
          >%（無視防禦那一條用）· 你現在的無視 {{ (ignoreDefense * 100).toFixed(2) }}%</span
        >
      </label>
    </template>
  </section>
</template>

<style scoped>
.eff-head {
  display: flex;
  align-items: center;
  gap: 6px;
}

.eff-help {
  width: 18px;
  height: 18px;
  border: 1px solid var(--border-color);
  border-radius: 50%;
  background: none;
  color: var(--muted-color);
  font-size: 11px;
  cursor: pointer;
}

.eff-toggle {
  width: 30px;
  height: 26px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: var(--input-bg);
  color: var(--text-color);
  cursor: pointer;
}

.eff-base {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  margin: 8px 0;
}

.eff-list {
  display: grid;
  gap: 4px;
}

.eff-row {
  display: grid;
  grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr) 56px 90px;
  align-items: center;
  gap: 8px;
  padding: 5px 8px;
  border-radius: var(--radius-sm);
  background: var(--input-bg);
}

.eff-label {
  font-size: 12px;
}

.eff-amount {
  width: 38px;
  padding: 0 3px;
  border: 1px solid var(--border-color);
  border-radius: 4px;
  background: rgba(27, 37, 66, 0.6);
  color: inherit;
  font: inherit;
  text-align: right;
}

.eff-track {
  height: 8px;
  border-radius: 999px;
  background: rgba(220, 232, 255, 0.12);
  overflow: hidden;
}

.eff-fill {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: var(--accent-color);
}

.eff-value {
  text-align: right;
}

.eff-unit {
  font-size: 11px;
}

.eff-note {
  grid-column: 1 / -1;
  color: var(--muted-color);
  font-size: 10px;
}

.eff-def {
  gap: 6px;
  margin-top: 8px;
  align-items: center;
}

.eff-def .input {
  width: 64px;
}
</style>
