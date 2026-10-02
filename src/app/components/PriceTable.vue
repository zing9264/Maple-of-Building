<script setup lang="ts">
// 材料價目表：所有花費都從這裡算。製作台右鍵改的卷軸價也是同一份。
//
// 排成方磚（一種材料一塊）而不是表格 —— 材料有四類、上百種，方磚一眼看得出分類與「改過沒」，
// 而且價格輸入框就在磚上，不用先找到那一列。改過的磚會亮起來，可以單獨還原或一鍵全還原。
// 圖示先用色塊＋字（之後有圖檔直接換掉 .mat-icon 裡的內容就好）。
import { computed, ref } from 'vue'
import { CUBES } from '../core/cube'
import {
  MESO_PER_TWD,
  PRICE_DATE,
  SCROLLS,
  TARGET_LABEL,
  defaultPrice,
  formatMeso,
  scrollTargetsFor,
  type ScrollTarget,
} from '../core/scrolls'
import { STAR_TICKETS, ticketId } from '../core/starTickets'
import { BASES, canTakeStar, isForOtherJob } from '../core/bases'
import { HAMMER_ID, HAMMER_MAX, expectedHammers } from '../core/hammer'
import { baseId, usePriceStore } from '../stores/prices'
import { useGameStore } from '../stores/game'
import { layerRules, recipeFromItem } from '../core/recipe'
import { maxStarFor, type JobCategory } from '@/building/core/starforce'

const emit = defineEmits<{ close: [] }>()
const prices = usePriceStore()
const game = useGameStore()

const changedCount = computed(
  () => Object.keys(prices.overrides).length + Object.keys(prices.settings.cubeTwd).length,
)

/** 裝備有圖就用圖（基底庫 757 件裡 752 件有）；方塊、卷軸、券沒有圖檔，用色塊方磚 */
const BASE_ICON = new Map(BASES.filter((base) => base.icon).map((base) => [base.name, base.icon!]))

// ── 強化卷 ──
const target = ref<ScrollTarget>('armor')
const search = ref('')
const scrollRows = computed(() =>
  SCROLLS.filter(
    (scroll) =>
      scroll.target === target.value &&
      (!search.value.trim() || scroll.name.includes(search.value.trim())),
  ),
)

// ── 裝備基底 ──
//
// 衝星爆裝的時候官方要你交出 N 件一模一樣的裝備 —— 那 N 件就是「自己點」那條路線
// 最大的一筆錢，沒填就算不出真正的成本。

/** 身上這幾件（每個名字一塊，附現在幾星） */
const wornBases = computed(() => {
  const current = game.active
  if (!current) return new Map<string, number>()
  const out = new Map<string, number>()
  for (const id of Object.values(current.worn)) {
    const item = current.items.find((entry) => entry.id === id)
    if (!item) continue
    const recipe = item.recipe ?? recipeFromItem(item.api)
    if (layerRules(recipe).star !== 'edit' || maxStarFor(recipe.level) < 18) continue
    if (!out.has(recipe.name)) out.set(recipe.name, recipe.star.count)
  }
  return out
})

/**
 * 基底分頁。跟強化卷同一套分類（scrollTargetsFor），所以兩邊的分頁名稱一致。
 *
 * 價目表是**全域管理**，不綁現在這隻角色 —— 你可能要幫戰士裝定價。所以職業不自動過濾，
 * 而是跟部位一樣做成「可選、沒選就是全部」。
 */
type BaseTab = '身上' | ScrollTarget | '其他'
const BASE_TABS: BaseTab[] = ['身上', 'armor', 'accessory', 'weapon1h', 'weapon2h', '其他']
const baseTabLabel = (tab: BaseTab) => (tab === '身上' || tab === '其他' ? tab : TARGET_LABEL[tab])
const baseTab = ref<BaseTab>('身上')
const baseSearch = ref('')
const basePart = ref('')
const baseJob = ref<JobCategory | ''>('')

const JOB_TABS: Array<{ id: JobCategory; label: string }> = [
  { id: 'warrior', label: '劍士' },
  { id: 'magician', label: '法師' },
  { id: 'bowman', label: '弓箭手' },
  { id: 'thief', label: '盜賊' },
  { id: 'pirate', label: '海盜' },
]

/**
 * 值得列出來填價的基底：
 *   1. **衝得到 18 星** —— 18 星以下開防爆不會爆，不需要賠裝價
 *   2. 衝得了星 —— 用觀察統計判斷（覺醒戒指那種 278 件全 0★ 的直接排除）
 */
const starrableBases = computed(() =>
  BASES.filter((base) => maxStarFor(base.level) >= 18 && canTakeStar(base.name) !== 'no'),
)

/** 這個分頁底下有哪些部位，給部位選單用 */
const basePartsInTab = computed(() => {
  const inTab = (base: (typeof BASES)[number]) => {
    const targets = scrollTargetsFor(base.part).targets
    return baseTab.value === '其他'
      ? targets.length === 0
      : targets.includes(baseTab.value as ScrollTarget)
  }
  return [...new Set(starrableBases.value.filter(inTab).map((base) => base.part))].sort((a, b) =>
    a.localeCompare(b, 'zh-Hant'),
  )
})

const baseRows = computed(() => {
  const needle = baseSearch.value.trim()
  const worn = wornBases.value
  const inTab = (base: (typeof BASES)[number]) => {
    const targets = scrollTargetsFor(base.part).targets
    return baseTab.value === '其他'
      ? targets.length === 0
      : targets.includes(baseTab.value as ScrollTarget)
  }
  const list = starrableBases.value.filter((base) => {
    if (needle) return base.name.includes(needle)
    if (baseTab.value === '身上') return worn.has(base.name)
    if (!inTab(base)) return false
    if (basePart.value && base.part !== basePart.value) return false
    if (baseJob.value && isForOtherJob(base.name, baseJob.value, base.part)) return false
    return true
  })
  // 照「等級降冪、名稱」排 —— 同系列的裝備等級一樣、名字前綴也一樣，
  // 這樣排它們就自然聚在一起（永恆*、神祕冥界*、阿斯特拉*…），不用去猜系列名。
  return list
    .map((base) => ({ ...base, stars: worn.get(base.name) }))
    .sort((a, b) => b.level - a.level || a.name.localeCompare(b.name, 'zh-Hant'))
})

/** 太長就截斷，畫面上說清楚還有幾件（用部位／職業／搜尋縮小範圍） */
const BASE_LIMIT = 120
const baseShown = computed(() => baseRows.value.slice(0, BASE_LIMIT))

const 億 = 100_000_000
/** 楓幣計價的欄位一律用「億」當單位輸入 —— 玩家講價就是講幾億 */
function setMeso(id: string, text: string): void {
  const n = Number(text)
  prices.setPrice(id, text.trim() && n >= 0 ? n * 億 : null)
}
const mineText = (id: string): string => {
  const mine = prices.overrides[id]
  return mine === undefined ? '' : String(mine / 億)
}
/** 磚上的字：拿名字裡最有辨識度的一個字當圖示 */
const glyph = (name: string): string => name.replace(/[（(].*$/, '').slice(0, 1)
</script>

<template>
  <div class="pt-backdrop" @click.self="emit('close')">
    <section class="card pt" @click.stop>
      <div class="row">
        <h3 class="card-title">材料價目表</h3>
        <span class="hint">推薦規劃器的每一筆花費都從這裡算</span>
        <span class="grow"></span>
        <button
          type="button"
          class="btn btn--sm"
          :disabled="!changedCount"
          @click="prices.resetAll()"
        >
          全部改回預設（{{ changedCount }}）
        </button>
        <button type="button" class="btn btn--sm" @click="emit('close')">關閉</button>
      </div>
      <p class="hint">
        匯率 1,000 台幣 = 250 億楓幣（{{ (MESO_PER_TWD / 1e4).toLocaleString() }} 萬楓幣 = 1
        台幣）。 預設價是 {{ PRICE_DATE }} 拍賣場的 7 日平均單個交易價，<b>不會自動更新</b> ——
        覺得不準就改成你看到的。亮起來的磚是你改過的。
      </p>

      <!-- 方塊：台幣計價（商城買的） -->
      <h4 class="pt-group">潛能・方塊 <small class="muted">台幣／顆</small></h4>
      <label class="row pt-toggle">
        <input v-model="prices.settings.cubeToTwd" type="checkbox" />
        <b>用商城價折台幣</b>
        <span class="hint">
          預設關：方塊多半是活動送的、有期限、不能存，只列顆數。打開之後，花費與規劃的「每千元」會把方塊算進去。
        </span>
      </label>
      <div class="mats">
        <div
          v-for="cube in CUBES"
          :key="cube.id"
          class="mat"
          :class="{ on: prices.settings.cubeTwd[cube.id] !== undefined }"
        >
          <span class="mat-icon mat-icon--cube">{{ glyph(cube.name) }}</span>
          <span class="mat-name" :title="cube.note">{{ cube.name }}</span>
          <span class="mat-def muted">{{
            prices.cubeUnit(cube.id) !== null ? `預設 ${prices.cubeUnit(cube.id)}` : '還沒有價'
          }}</span>
          <input
            class="input num mat-input"
            inputmode="decimal"
            :value="prices.settings.cubeTwd[cube.id] ?? ''"
            placeholder="—"
            @change="
              prices.setCubeTwd(cube.id, Number(($event.target as HTMLInputElement).value) || null)
            "
          />
          <button
            type="button"
            class="mat-reset"
            :disabled="prices.settings.cubeTwd[cube.id] === undefined"
            title="還原成預設"
            @click="prices.setCubeTwd(cube.id, null)"
          >
            ↺
          </button>
        </div>
        <div class="mat mat--fixed">
          <span class="mat-icon mat-icon--essence">氣</span>
          <span class="mat-name">神祕的氣息</span>
          <span class="mat-def muted">每週 2,000（鎖詞 4 次）</span>
          <span class="mat-note muted">買不到，只能等</span>
        </div>
      </div>

      <!-- 星力券：楓幣計價 -->
      <h4 class="pt-group">星力・強化券 <small class="muted">億楓幣／張</small></h4>
      <p class="hint">
        指定券直接跳到那一星、突破券 +1 星。算星力成本時會對星數做 DP，取總價最低的券組合。
      </p>
      <div class="mats">
        <div
          v-for="ticket in STAR_TICKETS"
          :key="ticket.label"
          class="mat"
          :class="{ on: prices.overrides[ticketId(ticket)] !== undefined }"
        >
          <span class="mat-icon mat-icon--star">{{ ticket.kind === 'assign' ? '指' : '破' }}</span>
          <span class="mat-name">{{ ticket.label }}</span>
          <span class="mat-def muted"
            >預設 {{ formatMeso(ticket.meso) }}{{ ticket.lowestOnly ? '（最低價）' : '' }}</span
          >
          <input
            class="input num mat-input"
            inputmode="decimal"
            :value="mineText(ticketId(ticket))"
            placeholder="—"
            @change="setMeso(ticketId(ticket), ($event.target as HTMLInputElement).value)"
          />
          <button
            type="button"
            class="mat-reset"
            :disabled="prices.overrides[ticketId(ticket)] === undefined"
            title="還原成預設"
            @click="prices.setPrice(ticketId(ticket), null)"
          >
            ↺
          </button>
        </div>
      </div>

      <!-- 白金鎚子 -->
      <h4 class="pt-group">白金鎚子 <small class="muted">億楓幣／支</small></h4>
      <p class="hint">
        多開卷軸格用的，一件最多 5 格。成功率越敲越低（60／30／12.5／5／2.5%，玩家實測、非官方），
        敲滿期望 {{ expectedHammers(HAMMER_MAX).toFixed(0) }} 支 —— 沒填價的話製作台只列支數。
      </p>
      <div class="mats">
        <div class="mat" :class="{ on: prices.overrides[HAMMER_ID] !== undefined }">
          <span class="mat-icon mat-icon--star">鎚</span>
          <span class="mat-name">白金鎚子</span>
          <span class="mat-def muted">
            {{
              prices.overrides[HAMMER_ID] !== undefined
                ? formatMeso(prices.overrides[HAMMER_ID])
                : '沒填'
            }}
          </span>
          <input
            class="input num mat-input"
            inputmode="decimal"
            :value="mineText(HAMMER_ID)"
            placeholder="—"
            @change="setMeso(HAMMER_ID, ($event.target as HTMLInputElement).value)"
          />
          <button
            type="button"
            class="mat-reset"
            :disabled="prices.overrides[HAMMER_ID] === undefined"
            title="清掉"
            @click="prices.setPrice(HAMMER_ID, null)"
          >
            ↺
          </button>
        </div>
      </div>

      <!-- 裝備基底：爆裝要賠的 -->
      <h4 class="pt-group">裝備基底 <small class="muted">億楓幣／件</small></h4>
      <p class="hint">
        衝星爆裝之後，官方的修復要「<b>N 件一模一樣的裝備</b> ＋ 楓幣」（18★ 賠 1 件、19★ 2 件、21★
        3 件、22★ 4 件）。那幾件就是這裡的價 ——
        它是「自己點」最大的一筆，沒填的話那條路線算不出台幣，只會列要賠幾件。
      </p>
      <div class="row pt-tabs">
        <button
          v-for="tab in BASE_TABS"
          :key="tab"
          type="button"
          class="chip"
          :class="{ on: baseTab === tab && !baseSearch.trim() }"
          @click="((baseTab = tab), (baseSearch = ''), (basePart = ''))"
        >
          {{ baseTabLabel(tab) }}
        </button>
        <input v-model="baseSearch" class="input grow" placeholder="搜名字…（找沒穿在身上的）" />
      </div>
      <!-- 部位與職業：沒選就是全部。價目表是全域的，不綁現在這隻角色 -->
      <div v-if="baseTab !== '身上' && !baseSearch.trim()" class="row pt-tabs">
        <span class="pt-filter-label">部位</span>
        <button type="button" class="chip" :class="{ on: !basePart }" @click="basePart = ''">
          全部
        </button>
        <button
          v-for="part in basePartsInTab"
          :key="part"
          type="button"
          class="chip"
          :class="{ on: basePart === part }"
          @click="basePart = part"
        >
          {{ part }}
        </button>
      </div>
      <div v-if="baseTab !== '身上' && !baseSearch.trim()" class="row pt-tabs">
        <span class="pt-filter-label">職業</span>
        <button type="button" class="chip" :class="{ on: !baseJob }" @click="baseJob = ''">
          全部
        </button>
        <button
          v-for="job in JOB_TABS"
          :key="job.id"
          type="button"
          class="chip"
          :class="{ on: baseJob === job.id }"
          @click="baseJob = job.id"
        >
          {{ job.label }}
        </button>
      </div>
      <p v-if="!baseRows.length" class="hint">這一類沒有衝得到 18 星的基底。</p>
      <p v-else-if="baseRows.length > baseShown.length" class="hint">
        共 {{ baseRows.length }} 件，先列前 {{ baseShown.length }} 件 ——
        用上面的部位、職業或搜尋縮小範圍。
      </p>
      <div v-if="baseRows.length" class="mats">
        <div
          v-for="base in baseShown"
          :key="base.name"
          class="mat"
          :class="{ on: prices.overrides[baseId(base.name)] !== undefined }"
        >
          <img
            v-if="BASE_ICON.get(base.name)"
            class="mat-icon mat-icon--img"
            :src="BASE_ICON.get(base.name)"
            alt=""
          />
          <span v-else class="mat-icon mat-icon--base">底</span>
          <span class="mat-name" :title="base.name">{{ base.name }}</span>
          <span class="mat-def muted">
            {{ base.part
            }}<template v-if="base.stars !== undefined">・身上 {{ base.stars }} 星</template> ·
            {{
              prices.overrides[baseId(base.name)] !== undefined
                ? formatMeso(prices.overrides[baseId(base.name)])
                : '沒填'
            }}
          </span>
          <input
            class="input num mat-input"
            inputmode="decimal"
            :value="mineText(baseId(base.name))"
            placeholder="—"
            @change="setMeso(baseId(base.name), ($event.target as HTMLInputElement).value)"
          />
          <button
            type="button"
            class="mat-reset"
            :disabled="prices.overrides[baseId(base.name)] === undefined"
            title="清掉"
            @click="prices.setPrice(baseId(base.name), null)"
          >
            ↺
          </button>
        </div>
      </div>

      <!-- 卷軸：楓幣計價 -->
      <h4 class="pt-group">
        強化卷 <small class="muted">億楓幣／張・{{ SCROLLS.length }} 種</small>
      </h4>
      <div class="row pt-tabs">
        <button
          v-for="(label, id) in TARGET_LABEL"
          :key="id"
          type="button"
          class="chip"
          :class="{ on: target === id }"
          @click="target = id"
        >
          {{ label }}
        </button>
        <input v-model="search" class="input grow" placeholder="搜名字…" />
      </div>
      <div class="mats">
        <div
          v-for="scroll in scrollRows"
          :key="scroll.id"
          class="mat"
          :class="{ on: prices.overrides[scroll.id] !== undefined }"
        >
          <span class="mat-icon mat-icon--scroll">{{ scroll.kind === 'magic' ? '魔' : '攻' }}</span>
          <span class="mat-name">{{ scroll.name }}</span>
          <span class="mat-def muted">
            {{
              defaultPrice(scroll) !== null
                ? `預設 ${formatMeso(defaultPrice(scroll)!)}${scroll.avg7d === null ? '（最低）' : ''}`
                : `還沒有價${scroll.listed ? `（掛 ${scroll.listed}）` : ''}`
            }}
            <template v-if="scroll.rate < 1">
              ・成功率 {{ Math.round(scroll.rate * 100) }}%
            </template>
          </span>
          <input
            class="input num mat-input"
            inputmode="decimal"
            :value="mineText(scroll.id)"
            placeholder="—"
            @change="setMeso(scroll.id, ($event.target as HTMLInputElement).value)"
          />
          <button
            type="button"
            class="mat-reset"
            :disabled="prices.overrides[scroll.id] === undefined"
            title="還原成預設"
            @click="prices.setPrice(scroll.id, null)"
          >
            ↺
          </button>
        </div>
      </div>
      <p class="hint">
        主屬性、手套卷軸現在都很便宜，不列（成本當 0）。成功率不到 100% 的卷，花費已經照 1／成功率
        算過了。星火不算成本（玩家都用活動免費的）。
      </p>
    </section>
  </div>
</template>

<style scoped>
.pt-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding: 40px 16px;
  background: rgba(12, 18, 38, 0.55);
  overflow: auto;
}

.pt {
  width: min(980px, 100%);
}

.pt-group {
  margin: 14px 0 4px;
  color: var(--accent-color);
}

.pt-toggle {
  gap: 8px;
  align-items: center;
}

.pt-tabs {
  gap: 4px;
  margin-bottom: 6px;
}

.pt-filter-label {
  align-self: center;
  margin-right: 2px;
  font-size: 11px;
  color: var(--muted-color);
}

/* 方磚：一種材料一塊，價格就在磚上改 */
.mats {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
  gap: 6px;
}

.mat {
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr) 76px 22px;
  grid-template-rows: auto auto;
  gap: 1px 7px;
  align-items: center;
  padding: 6px 7px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: var(--input-bg);
  font-size: var(--fs-md);
}

.mat.on {
  border-color: var(--accent-color);
  box-shadow: inset 0 0 0 1px var(--accent-color);
}

/*
 * 每一格都給明確座標。不能靠自動排版 —— 有明確 grid-row 的項目會**先**被放置，
 * 所以 input／reset 會搶在名字前面佔走欄位，名字被擠到最後一欄只剩兩個字的寬。
 *
 *   第 1 列： [圖] [名稱 ..............................]
 *   第 2 列： [圖] [預設值／說明 ...] [輸入] [↺]
 *
 * 名字獨佔一整列，因為道具名可以很長（「神祕冥界幽靈魔導士手套」「指定券 → 15 星」）；
 * 輸入框跟預設值並排，讀起來就是「預設 54 → 你填的」。
 */
.mat-icon {
  grid-area: 1 / 1 / 3 / 2;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: var(--radius-sm);
  font-weight: 700;
  color: #0e1428;
}

.mat-icon--cube {
  background: #b58bff;
}
.mat-icon--scroll {
  background: #7fb7ec;
}
.mat-icon--star {
  background: #f0c46a;
}
.mat-icon--essence {
  background: #7fe0d0;
}
.mat-icon--base {
  background: #d9a7a7;
}

/* 真的道具圖：不上底色，讓遊戲的圖自己說話 */
.mat-icon--img {
  background: transparent;
  object-fit: contain;
}

.mat-name {
  grid-area: 1 / 2 / 2 / 5;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mat-def,
.mat-note {
  grid-area: 2 / 2 / 3 / 3;
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mat-input {
  grid-area: 2 / 3 / 3 / 4;
  height: var(--density-control-h);
  padding: 0 5px;
}

.mat-reset {
  grid-area: 2 / 4 / 3 / 5;
  width: 22px;
  height: var(--density-control-h);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--muted-color);
  cursor: pointer;
}

.mat-reset:disabled {
  opacity: 0.3;
  cursor: default;
}

.mat--fixed .mat-note {
  grid-area: 2 / 3 / 3 / 5;
  text-align: right;
}
</style>
