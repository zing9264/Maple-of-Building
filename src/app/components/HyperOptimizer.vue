<script setup lang="ts">
// 極限屬性最佳化：放在規格效率表底下。把現在配的 7 項拿掉，在同樣的點數裡找打王傷害最高的配法。
// 照**這一組 SET 全身**算，換了裝建議會跟著變。王防禦固定 380%（玩家要的）。
import { computed, ref, watch } from 'vue'
import { getJobByName } from '@/data/jobs'
import { hyperValue, planHyper, type HyperKey } from '../core/hyper'
import { ignoreDefenseAfterSwap } from '../core/model'
import { useColumns } from '../composables/useColumns'
import { useGameStore, type SetId } from '../stores/game'

const props = defineProps<{ setId: SetId }>()

const BOSS_DEFENSE = 3.8

const game = useGameStore()
const columns = useColumns()

const KEY = 'mb2.hyper'
const open = ref(localStorage.getItem(KEY) !== 'closed')
watch(open, (value) => localStorage.setItem(KEY, value ? 'open' : 'closed'))
const showHelp = ref(false)

const sources = computed(() => game.active?.sources ?? null)
const loadout = computed(() => columns.column(props.setId))

/** 惡復、傑諾的戰鬥力公式不一樣，主屬也不是一般的屬性 —— 先不做 */
const unsupported = computed(() => {
  const job = sources.value ? getJobByName(sources.value.job) : null
  const category = job?.category ?? 'normal'
  return category === 'normal' ? null : `${sources.value?.job} 還沒支援`
})

const ignoreDefense = computed(() => {
  const worn = columns.worn.value
  const set = loadout.value
  const entry = sources.value?.stat.find((s) => s.stat_name === '無視防禦率')
  const panel = Number(entry?.stat_value) || 0
  if (!worn || !set) return panel / 100
  return (
    ignoreDefenseAfterSwap(panel, worn.stats.ignoreDefenseParts, set.stats.ignoreDefenseParts) /
    100
  )
})

const plan = computed(() => {
  const src = sources.value
  const set = loadout.value
  if (!open.value || !src || !set || unsupported.value) return null
  return planHyper({
    entries: src.hyperStat,
    slots: set.slots,
    remain: src.hyperStatRemain,
    level: src.level,
    powerWith: set.powerWithHyper,
    ignoreDefense: ignoreDefense.value,
    bossDefense: BOSS_DEFENSE,
  })
})

const labelOf = (key: HyperKey): string => {
  const set = loadout.value
  switch (key) {
    case 'main':
      return set?.labels.main ?? '主屬'
    case 'sub':
      return set?.labels.sub ?? '副屬'
    case 'attack':
      return set?.labels.attack ?? '攻擊力'
    case 'damage':
      return '傷害'
    case 'boss':
      return 'BOSS 傷害'
    case 'critDamage':
      return '爆擊傷害'
    case 'ignoreDefense':
      return '無視防禦'
  }
}
const isPercent = (key: HyperKey) => !['main', 'sub', 'attack'].includes(key)
const valueText = (key: HyperKey, level: number) =>
  level > 0 ? `+${hyperValue(key, level)}${isPercent(key) ? '%' : ''}` : '—'

const wan = (n: number): string => {
  const v = Math.round(n)
  if (v < 10000) return v.toLocaleString()
  const yi = Math.floor(v / 1e8)
  const w = Math.floor((v % 1e8) / 1e4)
  const rest = v % 1e4
  return `${yi ? `${yi}億` : ''}${w ? `${w}萬` : ''}${rest}`
}
const pct = (n: number, digits = 2) => `${(n * 100).toFixed(digits)}%`
const unchanged = computed(() => plan.value?.rows.every((r) => r.current === r.best) ?? false)
</script>

<template>
  <section class="card hyp">
    <div class="hyp-head">
      <h3 class="card-title">極限屬性最佳化</h3>
      <button type="button" class="hyp-help" aria-label="這是什麼" @click="showHelp = !showHelp">
        ?
      </button>
      <span class="grow"></span>
      <button
        type="button"
        class="hyp-toggle"
        :aria-label="open ? '收起' : '展開'"
        @click="open = !open"
      >
        {{ open ? '︿' : '﹀' }}
      </button>
    </div>
    <p v-if="showHelp" class="hint">
      把你現在配的主屬、副屬、攻擊、傷害、BOSS、爆傷、無視這 7 項拿掉，在同樣的點數裡找<b
        >打 380% 防禦的王</b
      >傷害最高的配法。照<b>{{ setId.replace('set', 'SET ') }} 全身</b
      >實際算，換了裝建議會跟著變。爆擊機率不算（喝藥水就滿）；經驗、HP 這些別的項目保留不動。
    </p>

    <template v-if="open">
      <p v-if="unsupported" class="empty">{{ unsupported }}。</p>
      <p v-else-if="!plan" class="empty">認不得這個職業，算不出來。</p>
      <template v-else>
        <div class="hyp-table">
          <span class="hyp-th">項目</span>
          <span class="hyp-th">現在</span>
          <span class="hyp-th">建議</span>
          <template v-for="row in plan.rows" :key="row.key">
            <span class="hyp-label">{{ labelOf(row.key) }}</span>
            <span class="num">
              Lv {{ row.current }} <small class="muted">{{ valueText(row.key, row.current) }}</small>
            </span>
            <span
              class="num"
              :class="{ up: row.best > row.current, down: row.best < row.current }"
            >
              Lv {{ row.best }} <small>{{ valueText(row.key, row.best) }}</small>
              <small v-if="row.best !== row.current">
                {{ row.best > row.current ? '▲' : '▼' }}{{ Math.abs(row.best - row.current) }}
              </small>
            </span>
          </template>
        </div>

        <div class="hyp-sum">
          <div>
            <span class="hint">打 380% 王的傷害</span>
            <b class="num" :class="{ up: plan.gain > 1e-9 }">
              {{ unchanged ? '已經是最佳' : `+${pct(plan.gain)}` }}
            </b>
          </div>
          <div>
            <span class="hint">戰鬥力</span>
            <span class="num">{{ wan(plan.current.power) }} → {{ wan(plan.best.power) }}</span>
          </div>
          <div>
            <span class="hint">無視防禦</span>
            <span class="num"
              >{{ pct(plan.current.ignoreDefense) }} → {{ pct(plan.best.ignoreDefense) }}</span
            >
          </div>
          <div>
            <span class="hint">點數</span>
            <span class="num">
              可用 {{ plan.budget }}（這 7 項 {{ plan.currentSpent }} ＋ 剩
              {{ plan.budget - plan.currentSpent }}）· 建議用 {{ plan.bestSpent }} · 剩
              {{ plan.budget - plan.bestSpent }}
            </span>
          </div>
        </div>

        <ul class="hyp-notes">
          <li v-if="plan.budgetFrom === 'level'">
            剩餘點數是依等級 {{ sources?.level }} 推算的 —— 這份同步紀錄沒有遊戲的數字，重新同步一次就會改用遊戲的。
          </li>
          <li v-if="plan.otherSpent > 0">其他項目佔 {{ plan.otherSpent }} 點，保留不動。</li>
          <li>
            無視防禦從同步當下的面板反推（{{ pct(ignoreDefense) }}，含當時身上的
            buff），拿掉現在的極限無視再疊回建議的等級。
          </li>
          <li>爆擊機率不算：喝藥水就會補滿。</li>
        </ul>
      </template>
    </template>
  </section>
</template>

<style scoped>
.hyp-head {
  display: flex;
  align-items: center;
  gap: 6px;
}

.hyp-help {
  width: 18px;
  height: 18px;
  border: 1px solid var(--border-color);
  border-radius: 50%;
  background: none;
  color: var(--muted-color);
  font-size: 11px;
  cursor: pointer;
}

.hyp-toggle {
  width: 30px;
  height: 26px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: var(--input-bg);
  color: var(--text-color);
  cursor: pointer;
}

.hyp-table {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.3fr);
  gap: 4px 8px;
  margin: 8px 0;
  font-size: 12px;
}

.hyp-th {
  color: var(--muted-color);
  font-size: 11px;
}

.hyp-label {
  font-weight: 600;
}

.hyp-table .up,
.hyp-sum .up {
  color: var(--good-color);
}

.hyp-table .down {
  color: var(--bad-color);
}

.hyp-sum {
  display: grid;
  gap: 4px;
  padding: 8px;
  border-radius: var(--radius-sm);
  background: var(--input-bg);
  font-size: 12px;
}

.hyp-sum > div {
  display: flex;
  gap: 8px;
  align-items: baseline;
}

.hyp-sum .hint {
  min-width: 96px;
}

.hyp-notes {
  margin: 6px 0 0;
  padding-left: 16px;
  color: var(--muted-color);
  font-size: 10px;
}
</style>
