<script setup lang="ts">
// 偵錯頁：回答「這個數字是怎麼來的、還有什麼沒算到」。
//
// 這個軟體遇到的錯幾乎都是特例 —— 某個職業的武器、某種新部位、某個帶能力值的時裝。
// 特例只有遇到了才知道，也只有拿著那隻角色的人才看得到。所以要讓玩家自己能查：
//   左邊：我們算了什麼（每件道具、每個來源）、哪些看到了但沒算、哪些看不懂
//   右邊：API 到底回了什麼（原始 JSON），答案常常就在我們沒取用的欄位裡
import { computed, ref } from 'vue'
import pkg from '../../../package.json'
import { buildShare, shareFileName } from '../core/share'
import { onlyActiveSnapshot } from '../core/snapshots'
import { resonanceAttack } from '../core/soul'
import { saveTextFile } from '../composables/useFileIO'
import { tooltipView } from '@/building/core/tooltipView'
import {
  auditFamiliars,
  auditItems,
  explainGap,
  setCountMismatches,
  sourceSummary,
} from '../core/detail'
import { useGameStore } from '../stores/game'
import { useColumns } from '../composables/useColumns'

const game = useGameStore()
const columns = useColumns()

const record = computed(() => game.active)
const worn = computed(() => columns.worn.value)

const items = computed(() =>
  worn.value ? auditItems(game.equipmentFor('worn'), worn.value.breakdown) : [],
)
const onlyProblems = ref(false)
const shownItems = computed(() =>
  onlyProblems.value
    ? items.value.filter((item) => item.problems.length || item.skipped.length || !item.counted)
    : items.value,
)
const problemCount = computed(() => items.value.filter((item) => item.problems.length).length)

const familiars = computed(() =>
  record.value
    ? auditFamiliars(
        record.value.familiars,
        new Map(
          Object.entries(game.familiarWorn).map(([slot, id]) => [
            game.familiarItems.find((item) => item.id === id)?.name ?? id,
            slot === 'summon' ? ('summon' as const) : ('bond' as const),
          ]),
        ),
      )
    : [],
)
const familiarProblems = computed(() => familiars.value.filter((entry) => entry.problems.length))

const sources = computed(() =>
  (worn.value?.derived.sources ?? []).map((source) => ({
    label: source.label,
    text: sourceSummary(source),
  })),
)

/**
 * 對帳沒過的每一項，換算成「少了多少基本數值／多少 %」。
 * 這是偵錯頁最該講的事：有一項對不上，就代表有來源沒算到（或同步當下有 buff），
 * 光列零件清單不會讓人發現 —— 沒算到的東西不在任何清單裡。
 */
const gaps = computed(() => {
  const current = worn.value
  if (!current) return []
  const KEYS = [current.slots.main, current.slots.sub, current.slots.attack]
  return current.checks
    .map((check, index) => ({ check, index }))
    .filter(({ check }) => !check.ok)
    .map(({ check, index }) => {
      const diff = Math.round((check.panel - check.rebuilt) * 100) / 100
      const sign = diff > 0 ? '多' : '少'
      // 前三項（主屬／副屬／攻擊力）有基本×％的交互作用，換算回去才看得懂；傷害類就是直接差幾 %
      const hint =
        index < 3
          ? explainGap(tooltipView(current.derived.sources, KEYS[index]).totals, check.panel)
          : `${Math.abs(diff)}%`
      // 差額剛好等於靈魂武器共鳴的攻擊力：API 的面板有算它，遊戲的提示框卻不一定有
      // （蓮實測：靈魂 Lv.15 → +35，API 3,831、遊戲與重建都是 3,774）。這不是算錯。
      const soul = columns.soul.value
      const resonance = soul ? resonanceAttack(soul.level) : 0
      const isSoul = index === 2 && resonance > 0 && hint.includes(`［基本數值］+${resonance}`)
      const because = isSoul
        ? ` —— 剛好是靈魂武器共鳴的攻擊力（Lv.${soul?.level} → +${resonance}）。API 把它算進面板；遊戲裡它列在「技能」那行，而且不是隨時都有。戰鬥力不含技能行，所以不影響結果`
        : ''
      return `${check.label}：API 面板比我們${sign} ${Math.abs(diff)}${hint ? `（等於 ${hint}）` : ''}${because}`
    })
})

const notes = computed(() => {
  if (!worn.value || !record.value) return []
  const out = [...setCountMismatches(worn.value.breakdown)]
  if (worn.value.weapon.unknownSet) {
    out.push(`認不得武器「${worn.value.weapon.name}」是哪個系列 —— 武器校正沒有做，戰鬥力會偏掉`)
  }
  const suspects = worn.value.breakdown.suspectItems
  if (suspects.length) out.push(`套裝少算的那幾件可能在這些沒收錄的道具裡：${suspects.join('、')}`)
  for (const entry of familiarProblems.value) {
    for (const problem of entry.problems) out.push(`萌獸「${entry.name}」：${problem}`)
  }
  for (const line of worn.value.derived.unrecognized) out.push(`看不懂而沒算進去：${line}`)
  for (const warning of record.value.warnings) out.push(`同步時的警告：${warning}`)
  if (!record.value.sources.cashItems) out.push('這份同步紀錄沒有時裝資料 —— 重新同步一次')
  return out
})

// ── 右邊：原始資料 ──

const raw = computed(() => (record.value ? game.rawResponses[record.value.name] : undefined))

/** 沒有原始回應（重開過程式）時，退而求其次給存檔裡整理過的那份 */
const blocks = computed(() => {
  if (raw.value) {
    return Object.entries(raw.value.responses).map(([path, data]) => ({ name: path, data }))
  }
  const current = record.value
  if (!current) return []
  return [
    ...Object.entries(current.sources).map(([key, data]) => ({ name: `sources.${key}`, data })),
    { name: 'familiars', data: current.familiars },
    { name: 'items（身上＋其他 preset＋自製）', data: current.items },
  ]
})

const search = ref('')
const opened = ref<Record<string, boolean>>({})

const rendered = computed(() =>
  blocks.value.map((block) => {
    const text = JSON.stringify(block.data, null, 2) ?? 'null'
    const needle = search.value.trim().toLowerCase()
    const hits = needle ? text.toLowerCase().split(needle).length - 1 : 0
    return { ...block, text, hits, size: text.length }
  }),
)
const visible = computed(() =>
  search.value.trim() ? rendered.value.filter((block) => block.hits) : rendered.value,
)

/** 搜尋時只留有命中的那幾行（含前後文），幾百 KB 的 JSON 才找得到東西 */
function excerpt(text: string): string {
  const needle = search.value.trim().toLowerCase()
  if (!needle) return text
  const lines = text.split('\n')
  const keep = new Set<number>()
  lines.forEach((line, index) => {
    if (!line.toLowerCase().includes(needle)) return
    for (let i = Math.max(0, index - 3); i <= Math.min(lines.length - 1, index + 3); i++)
      keep.add(i)
  })
  const out: string[] = []
  let last = -1
  for (const index of [...keep].sort((a, b) => a - b)) {
    if (last >= 0 && index > last + 1) out.push('  ⋯')
    out.push(lines[index])
    last = index
  }
  return out.join('\n')
}

// ── 匯出偵錯資料：角色＋原始回應＋對帳結果，一個檔案傳給開發者 ──
const exported = ref('')
async function exportDebug(): Promise<void> {
  const current = record.value
  if (!current || !worn.value) return
  // 只帶現在這份快照：畫面上有問題的就是這一份，舊的快照不需要一起送
  const file = buildShare([onlyActiveSnapshot(current)], pkg.version, {
    character: current.name,
    responses: raw.value?.responses ?? {},
    checks: {
      power: worn.value.power,
      checks: worn.value.checks,
      notes: notes.value,
      unknownItems: worn.value.breakdown.unknownItems,
      sets: worn.value.breakdown.sets,
    },
  })
  const saved = await saveTextFile(shareFileName(`偵錯-${current.name}`), JSON.stringify(file))
  exported.value = saved
    ? raw.value
      ? '已匯出。檔案裡沒有 API Key。'
      : '已匯出（沒有 API 原始回應 —— 重新同步一次再匯出會更完整）。檔案裡沒有 API Key。'
    : ''
}

const copied = ref('')
async function copy(name: string, text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    copied.value = name
    setTimeout(() => (copied.value = ''), 1500)
  } catch {
    copied.value = ''
  }
}
const kb = (chars: number): string => `${Math.max(1, Math.round(chars / 1024))} KB`
</script>

<template>
  <div v-if="!record || !worn" class="card">
    <p class="empty">還沒同步過角色。先到「同步」頁撈一次資料。</p>
  </div>

  <div v-else class="debug">
    <!-- 左：我們算了什麼 -->
    <div class="debug-col">
      <section class="card">
        <div class="row">
          <h3 class="card-title debug-title">先看這裡</h3>
          <span class="grow"></span>
          <button
            type="button"
            class="btn"
            title="角色資料＋API 原始回應＋對帳結果，存成一個檔案。不含 API Key"
            @click="exportDebug"
          >
            匯出偵錯資料
          </button>
        </div>
        <p v-if="exported" class="hint">{{ exported }}</p>
        <p v-if="!notes.length && !gaps.length" class="hint">沒有已知的可疑之處。</p>
        <template v-if="gaps.length">
          <p v-for="gap in gaps" :key="gap" class="warn debug-note">{{ gap }}</p>
          <p class="hint">
            對不上有兩種可能，先分辨是哪一種：到遊戲裡把滑鼠移到那個屬性上，跟「同步」頁的逐行對照一行一行比。
            <b>遊戲現在的數字跟我們一樣、只有 API 面板不同</b> → 同步當下身上有
            buff（特殊戒指、技能），不是算錯，重新同步就好。
            <b>遊戲的提示框比我們多一行、或某一行數字比較大</b> → 有來源沒算到，把那一行告訴我們。
          </p>
        </template>
        <p v-for="note in notes" :key="note" class="warn debug-note">{{ note }}</p>
        <p v-if="worn.breakdown.unknownItems.length" class="hint">
          套裝對照表沒收錄的道具：{{ worn.breakdown.unknownItems.join('、') }}。 這不是問題 ——
          大部分道具本來就沒有套裝；API 的套裝清單裡每一組我們都數得一樣多，
          就代表這些真的沒有。只有哪一組少算了，上面才會出現黃字。
        </p>
        <p class="hint">
          對帳對不上時的順序：先看這一格 → 到「同步」頁的逐行對照，跟遊戲提示框一行一行比 →
          差在「裝備道具」就點開看是哪一件 → 都對得上卻還是差，多半是右邊 API
          回了某個我們沒取用的欄位。
        </p>
      </section>

      <section class="card">
        <div class="row">
          <h3 class="card-title debug-title">身上的道具 {{ items.length }} 件</h3>
          <span v-if="problemCount" class="tag debug-bad">{{ problemCount }} 件有問題</span>
          <span class="grow"></span>
          <label class="hint debug-check">
            <input v-model="onlyProblems" type="checkbox" /> 只看有沒算到的
          </label>
        </div>
        <div class="debug-table">
          <div v-for="item in shownItems" :key="item.slot" class="debug-item">
            <img v-if="item.icon" :src="item.icon" alt="" />
            <span v-else></span>
            <div class="debug-item-body">
              <div>
                <b>{{ item.name }}</b> <small>{{ item.slot }}</small>
              </div>
              <div v-if="item.counted" class="debug-counted">算進去：{{ item.counted }}</div>
              <div v-else class="debug-none">對戰鬥力沒有貢獻（沒有相關能力值）</div>
              <div v-for="line in item.skipped" :key="line" class="debug-skipped">
                沒算：{{ line }}
              </div>
              <div v-for="line in item.problems" :key="line" class="debug-problem">
                ⚠ {{ line }}
              </div>
            </div>
          </div>
        </div>
      </section>

      <section class="card">
        <div class="row">
          <h3 class="card-title debug-title">萌獸 {{ familiars.length }} 隻</h3>
          <span v-if="familiarProblems.length" class="tag debug-bad">
            {{ familiarProblems.length }} 隻有問題
          </span>
          <span class="hint debug-inline">從 API 那一邊往回對：API 說上場的，我們有沒有算</span>
        </div>
        <p v-if="!familiars.length" class="hint">API 沒有回任何萌獸。</p>
        <div class="debug-table">
          <div v-for="entry in familiars" :key="entry.name" class="debug-item debug-item--plain">
            <div class="debug-item-body">
              <div>
                <b>{{ entry.name }}</b> <small>{{ entry.place }}</small>
              </div>
              <div class="debug-skipped">API：{{ entry.lines.join('、') || '（沒有詞條）' }}</div>
              <div v-if="entry.counted" class="debug-counted">算進去：{{ entry.counted }}</div>
              <div v-else-if="entry.place !== '沒上場'" class="debug-none">
                上場了，但沒有會進面板的詞條（固定值是萌獸自己的，不是角色的）
              </div>
              <div v-for="line in entry.problems" :key="line" class="debug-problem">
                ⚠ {{ line }}
              </div>
            </div>
          </div>
        </div>
      </section>

      <section class="card">
        <h3 class="card-title">裝備以外的來源</h3>
        <div v-for="source in sources" :key="source.label" class="debug-source">
          <b>{{ source.label }}</b>
          <span :class="{ 'debug-none': !source.text }">
            {{ source.text || '（對戰鬥力沒有貢獻）' }}
          </span>
        </div>
        <p class="hint">
          套裝效果、靈魂、每件裝備的分層，在「同步」頁的逐行對照點「裝備道具 ▸」看；
          生效中的套裝在「裝備」頁。
        </p>
      </section>
    </div>

    <!-- 右：API 回了什麼 -->
    <div class="debug-col">
      <section class="card">
        <div class="row">
          <h3 class="card-title debug-title">
            {{ raw ? 'API 原始回應' : '存檔裡的資料（整理過的）' }}
          </h3>
          <span class="grow"></span>
          <input
            v-model="search"
            class="input debug-search"
            placeholder="搜尋（例：soul、全屬性、拼圖）"
          />
        </div>
        <p v-if="!raw" class="warn">
          原始回應只留在記憶體，程式重開就沒了。要看 API
          一字不漏回了什麼，到「同步」頁重新同步一次。
        </p>
        <p v-else class="hint">
          {{ raw.fetchedAt.slice(0, 19).replace('T', ' ') }} 同步的。不含 API Key ——
          金鑰只放在請求標頭，不在回應裡。
        </p>
        <p v-if="search.trim() && !visible.length" class="hint">沒有任何一個端點含有這個字。</p>

        <details
          v-for="block in visible"
          :key="block.name"
          class="debug-block"
          :open="opened[block.name] || Boolean(search.trim())"
          @toggle="opened[block.name] = ($event.target as HTMLDetailsElement).open"
        >
          <summary>
            <code>{{ block.name }}</code>
            <small>{{ kb(block.size) }}</small>
            <span v-if="block.hits" class="tag tag--accent">{{ block.hits }} 處</span>
            <span class="grow"></span>
            <button type="button" class="btn btn--sm" @click.prevent="copy(block.name, block.text)">
              {{ copied === block.name ? '已複製' : '複製 JSON' }}
            </button>
          </summary>
          <pre v-if="opened[block.name] || search.trim()">{{ excerpt(block.text) }}</pre>
        </details>
      </section>
    </div>
  </div>
</template>

<style scoped>
.debug {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: var(--space-5);
  align-items: start;
}

.debug-col {
  display: grid;
  gap: var(--space-5);
  min-width: 0;
}

.debug-title {
  margin: 0;
}

.debug-note {
  margin: 4px 0;
}

.debug-bad {
  color: var(--warn-color);
}

.debug-check {
  display: flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
}

.debug-table {
  display: grid;
  gap: 2px;
  margin-top: 6px;
}

.debug-item {
  display: grid;
  grid-template-columns: 26px minmax(0, 1fr);
  gap: 8px;
  padding: 3px 6px;
  border-radius: var(--radius-sm);
  background: var(--input-bg);
  font-size: var(--fs-sm);
  line-height: 1.55;
}

.debug-item--plain {
  grid-template-columns: minmax(0, 1fr);
}

.debug-inline {
  margin: 0;
}

.debug-item > img {
  width: 24px;
  height: 24px;
  object-fit: contain;
}

.debug-item small {
  color: var(--muted-color);
}

.debug-counted {
  color: var(--good-color);
}

.debug-none,
.debug-skipped {
  color: var(--muted-color);
}

.debug-problem {
  color: var(--warn-color);
}

.debug-source {
  display: grid;
  grid-template-columns: 110px minmax(0, 1fr);
  gap: 8px;
  padding: 2px 0;
  font-size: var(--fs-sm);
  line-height: 1.55;
  border-bottom: 1px solid rgba(220, 232, 255, 0.08);
}

.debug-search {
  width: 220px;
}

.debug-block {
  margin-top: 4px;
  border-radius: var(--radius-sm);
  background: var(--input-bg);
  font-size: var(--fs-sm);
}

.debug-block > summary {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px;
  cursor: pointer;
}

.debug-block small {
  color: var(--muted-color);
}

.debug-block > pre {
  margin: 0;
  padding: 6px 10px;
  max-height: 420px;
  overflow: auto;
  font-size: 11px;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-all;
  border-top: 1px solid rgba(220, 232, 255, 0.12);
  user-select: text;
}

@media (max-width: 1320px) {
  .debug {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
