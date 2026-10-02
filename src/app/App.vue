<script setup lang="ts">
// 外殼：三頁，一條主動線。同步 → 裝備 → 製作台。
//
// 舊版是十個分頁，每次都要切來切去。判斷分頁對不對的標準：每一頁都能用一句話
// 說清楚它回答什麼問題。
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import pkg from '../../package.json'
import { storeToRefs } from 'pinia'
import { useCraftStore, type PageId } from './stores/craft'
import { useGameStore } from './stores/game'
import { UI_SCALES, stepUiScale, uiScale } from './composables/useUiScale'
import PriceTable from './components/PriceTable.vue'
import UpdateDialog from './components/UpdateDialog.vue'
import { checkUpdate, type UpdateInfo } from './services/updater'
import CraftPage from './views/CraftPage.vue'
import DebugPage from './views/DebugPage.vue'
import GearPage from './views/GearPage.vue'
import PlanPage from './views/PlanPage.vue'
import SyncPage from './views/SyncPage.vue'

const game = useGameStore()
const craft = useCraftStore()
const { page } = storeToRefs(craft)

const PAGES: ReadonlyArray<{ id: PageId; label: string }> = [
  { id: 'sync', label: '同步' },
  { id: 'gear', label: '裝備' },
  { id: 'craft', label: '製作台' },
  { id: 'plan', label: '規劃' },
]

// ── 管理選單：散在各頁的設定收在這裡 ──
const manageOpen = ref(false)
const priceTableOpen = ref(false)
const ISSUES_URL = 'https://github.com/zing9264/Maple-of-Building/issues/new'

function goSync(): void {
  page.value = 'sync'
  manageOpen.value = false
}
function openPrices(): void {
  priceTableOpen.value = true
  manageOpen.value = false
}
// ── 更新：啟動時安靜地查一次，有新版就在「管理」上亮一個點 ──
// 查不到（沒網路、被 GitHub 擋）就當沒這回事 —— 這不是玩家開程式要做的事，不能跳錯誤吵他。
const updateOpen = ref(false)
const updateInfo = ref<UpdateInfo | null>(null)
function openUpdate(): void {
  updateOpen.value = true
  manageOpen.value = false
}
onMounted(() => {
  checkUpdate()
    .then((info) => (updateInfo.value = info))
    .catch(() => undefined)
})

function report(): void {
  window.open(`${ISSUES_URL}?title=${encodeURIComponent(`[${pkg.version}] `)}`, '_blank')
  manageOpen.value = false
}
const closeManage = (): void => {
  manageOpen.value = false
}
onMounted(() => window.addEventListener('click', closeManage))
onBeforeUnmount(() => window.removeEventListener('click', closeManage))

const who = computed(() => game.active)

/** 0.1.0 → BETA v0.1 */
const versionLabel = `BETA v${pkg.version.split('.').slice(0, 2).join('.')}`
</script>

<template>
  <header class="bar">
    <span class="bar-brand">Maple of Building</span>
    <span class="bar-version" :title="`版本 ${pkg.version}`">{{ versionLabel }}</span>
    <nav class="bar-nav">
      <button
        v-for="(entry, index) in PAGES"
        :key="entry.id"
        type="button"
        class="bar-tab"
        :class="{ on: page === entry.id }"
        @click="page = entry.id"
      >
        <span class="bar-step">{{ index + 1 }}</span>
        {{ entry.label }}
      </button>
    </nav>
    <span class="grow"></span>
    <!-- 偵錯不在主動線上，所以不編號、靠右放 -->
    <button
      type="button"
      class="bar-tab bar-tab--aside"
      :class="{ on: page === 'debug' }"
      title="數字對不上的時候來這裡：每件道具算了什麼、API 到底回了什麼"
      @click="page = 'debug'"
    >
      偵錯
    </button>
    <!-- 管理：存檔、API Key、匯出匯入、價目表、介面縮放、回報問題 -->
    <span class="bar-manage" @click.stop>
      <button
        type="button"
        class="bar-tab bar-tab--aside"
        :class="{ on: manageOpen }"
        @click="manageOpen = !manageOpen"
      >
        管理 ▾<span v-if="updateInfo?.newer" class="bar-dot" aria-label="有新版"></span>
      </button>
      <div v-if="manageOpen" class="pop menu bar-menu">
        <button type="button" class="menu-item" @click="goSync">
          存檔、API Key、匯出／匯入… <small class="muted">（同步頁）</small>
        </button>
        <button type="button" class="menu-item" @click="openPrices">價目表…</button>
        <button type="button" class="menu-item" @click="openUpdate">
          更新與存檔…
          <small v-if="updateInfo?.newer" class="good">有新版 v{{ updateInfo.latest }}</small>
        </button>
        <div class="menu-sep"></div>
        <div class="menu-note">介面縮放</div>
        <span class="bar-scale">
          <button
            type="button"
            :disabled="uiScale <= UI_SCALES[0]"
            aria-label="縮小介面"
            @click="stepUiScale(-1)"
          >
            A−
          </button>
          <small>{{ Math.round(uiScale * 100) }}%</small>
          <button
            type="button"
            :disabled="uiScale >= UI_SCALES[UI_SCALES.length - 1]"
            aria-label="放大介面"
            @click="stepUiScale(1)"
          >
            A+
          </button>
        </span>
        <div class="menu-sep"></div>
        <button type="button" class="menu-item" @click="report">回報問題 ↗</button>
        <div class="menu-note">
          回報時附「匯出偵錯資料」的檔案就好，<b>不要附 mapledata.json</b>（裡面有你的 API Key）。
        </div>
        <div class="menu-note">關於 · {{ versionLabel }}（{{ pkg.version }}）</div>
      </div>
    </span>
    <span v-if="who" class="bar-who">
      <img v-if="who.image" :src="who.image" alt="" />
      {{ who.name }}
      <small>{{ who.sources.job }} · Lv.{{ who.sources.level }}</small>
    </span>
  </header>

  <main class="page">
    <SyncPage v-if="page === 'sync'" />
    <GearPage v-else-if="page === 'gear'" />
    <DebugPage v-else-if="page === 'debug'" />
    <PlanPage v-else-if="page === 'plan'" />
    <CraftPage v-else />
  </main>
  <PriceTable v-if="priceTableOpen" @close="priceTableOpen = false" />
  <UpdateDialog v-if="updateOpen" :preloaded="updateInfo" @close="updateOpen = false" />
</template>

<style scoped>
.bar {
  position: sticky;
  top: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  gap: 14px;
  height: var(--compact-toolbar-h);
  padding: 0 16px;
  background: rgba(27, 37, 66, 0.92);
  border-bottom: 1px solid var(--border-soft);
  backdrop-filter: blur(8px);
}

/* 有新版的提示點 */
.bar-dot {
  width: 7px;
  height: 7px;
  margin-left: 2px;
  border-radius: 50%;
  background: var(--warn-color);
}

.bar-version {
  padding: 1px 6px;
  border-radius: 8px;
  border: 1px solid var(--warn-color);
  color: var(--warn-color);
  font-size: 10px;
  letter-spacing: 0.04em;
  white-space: nowrap;
}

.bar-brand {
  font-size: var(--fs-lg);
  font-weight: 700;
  letter-spacing: 0.02em;
}

.bar-nav {
  display: flex;
  gap: 4px;
}

.bar-tab {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 14px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: none;
  font-size: var(--fs-md);
  font-weight: 600;
  color: #c8d4e8;
  cursor: pointer;
}

.bar-tab:hover:not(:disabled) {
  border-color: var(--border-color);
}

.bar-tab.on {
  background: var(--accent-color);
  color: var(--accent-ink);
  font-weight: 700;
}

.bar-tab:disabled {
  opacity: 0.4;
  cursor: default;
}

.bar-step {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border-radius: 999px;
  background: rgba(220, 232, 255, 0.16);
  font-size: 10px;
}

.bar-tab.on .bar-step {
  background: rgba(27, 37, 66, 0.22);
}

.bar-manage {
  position: relative;
}

.bar-menu {
  position: absolute;
  top: 36px;
  right: 0;
  width: 260px;
}

.bar-scale {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px 8px 6px;
}

.bar-scale > button {
  height: 22px;
  padding: 0 6px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: var(--input-bg);
  color: var(--text-color);
  font: inherit;
  font-size: var(--fs-sm);
  cursor: pointer;
}

.bar-scale > button:disabled {
  opacity: 0.35;
  cursor: default;
}

.bar-scale > small {
  min-width: 34px;
  text-align: center;
  color: var(--muted-color);
}

.bar-who {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: var(--fs-md);
  font-weight: 700;
}

.bar-who img {
  width: 30px;
  height: 30px;
  object-fit: contain;
  image-rendering: pixelated;
}

.bar-who small {
  font-weight: 400;
  color: var(--muted-color);
}

.page {
  padding: 14px 16px 40px;
  max-width: 1600px;
  margin: 0 auto;
}
</style>
