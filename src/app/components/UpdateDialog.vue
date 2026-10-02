<script setup lang="ts">
// 更新與存檔：檢查新版、一鍵更新、從舊版資料夾接手存檔。
//
// 可攜版以前的更新方式是「下載新的 zip、解壓到新資料夾」—— 存檔留在舊資料夾，
// 看起來就像資料全部不見。這裡把兩件事都解掉：
//   更新      原地換掉 exe，存檔完全不動
//   接手存檔  還在用舊資料夾那一版的人，指一下舊資料夾就搬過來
import { onMounted, ref } from 'vue'
import pkg from '../../../package.json'
import { getDataLocation, type DataLocation } from '@/building/services/dataFile'
import {
  applyUpdate,
  canSelfUpdate,
  checkUpdate,
  importSaveFromFolder,
  restartApp,
  type UpdateInfo,
} from '../services/updater'

const props = defineProps<{ preloaded?: UpdateInfo | null }>()
const emit = defineEmits<{ close: [] }>()

const desktop = canSelfUpdate()
const info = ref<UpdateInfo | null>(props.preloaded ?? null)
const state = ref<'idle' | 'checking' | 'updating' | 'done'>('idle')
const error = ref('')
const location = ref<DataLocation | null>(null)
const importNote = ref('')

async function check(): Promise<void> {
  state.value = 'checking'
  error.value = ''
  try {
    info.value = await checkUpdate()
  } catch (reason) {
    error.value = String(reason)
  } finally {
    state.value = 'idle'
  }
}

async function update(): Promise<void> {
  state.value = 'updating'
  error.value = ''
  try {
    await applyUpdate()
    state.value = 'done'
  } catch (reason) {
    error.value = String(reason)
    state.value = 'idle'
  }
}

function openPage(): void {
  if (info.value?.page_url) window.open(info.value.page_url, '_blank')
}

async function importSave(): Promise<void> {
  importNote.value = ''
  error.value = ''
  if (
    !window.confirm(
      '接手舊版存檔會「整份取代」現在這裡的資料（角色、物品欄、價目表、API Key）。\n\n' +
        '接下來請選舊版的資料夾（裡面有 mapledata.json 的那一個）。要繼續嗎？',
    )
  )
    return
  try {
    const result = await importSaveFromFolder()
    if (!result) return
    importNote.value = `已接手（${result.keys} 筆設定，存於 ${result.savedAt.slice(0, 10)}）。重新載入中…`
    window.location.reload()
  } catch (reason) {
    error.value = String(reason)
  }
}

onMounted(async () => {
  if (!desktop) return
  location.value = await getDataLocation().catch(() => null)
  if (!info.value) await check()
})
</script>

<template>
  <div class="up-backdrop" @click.self="emit('close')">
    <section class="card up" @click.stop>
      <div class="row">
        <h3 class="card-title">更新與存檔</h3>
        <span class="grow"></span>
        <button type="button" class="btn btn--sm" @click="emit('close')">關閉</button>
      </div>

      <p v-if="!desktop" class="hint">
        這是網頁版（開發用），沒有執行檔可以更新。桌面版才有這個功能。
      </p>

      <template v-else>
        <!-- 更新 -->
        <h4 class="up-group">程式版本</h4>
        <div class="row up-line">
          <span
            >現在是 <b class="num">v{{ pkg.version }}</b></span
          >
          <template v-if="info">
            <span v-if="info.newer" class="tag tag--good">有新版 v{{ info.latest }}</span>
            <span v-else class="muted">已經是最新版</span>
          </template>
          <span class="grow"></span>
          <button type="button" class="btn btn--sm" :disabled="state !== 'idle'" @click="check">
            {{ state === 'checking' ? '檢查中…' : '檢查更新' }}
          </button>
        </div>

        <template v-if="info?.newer && state !== 'done'">
          <pre v-if="info.notes" class="up-notes">{{ info.notes }}</pre>
          <div class="row up-line">
            <button
              v-if="info.has_asset && info.writable"
              type="button"
              class="btn btn--primary"
              :disabled="state !== 'idle'"
              @click="update"
            >
              {{ state === 'updating' ? '下載並驗證中…' : `更新到 v${info.latest}` }}
            </button>
            <button type="button" class="btn" @click="openPage">開啟下載頁 ↗</button>
          </div>
          <p v-if="!info.has_asset" class="hint warn-text">
            這一版沒有附自動更新用的檔案，請到下載頁手動下載。
          </p>
          <p v-else-if="!info.writable" class="hint warn-text">
            程式所在的資料夾寫不進去（例如放在 Program Files），沒辦法原地換檔。
            把整個資料夾搬到桌面或文件夾再更新，或到下載頁手動下載。
          </p>
          <p v-else class="hint">
            只會換掉執行檔，<b>存檔不會動</b>。下載的檔案會先驗證是我們發布的才換上去；
            驗不過就什麼都不改。
          </p>
        </template>

        <div v-if="state === 'done'" class="up-done">
          <p><b>新版已經換好了。</b>重新啟動之後就是 v{{ info?.latest }}，資料都在。</p>
          <button type="button" class="btn btn--primary" @click="restartApp()">重新啟動</button>
        </div>

        <!-- 存檔 -->
        <h4 class="up-group">存檔</h4>
        <p v-if="location" class="hint up-path">
          存檔在 <code>{{ location.file }}</code>
          <template v-if="location.source === 'appdata'"
            >（程式的資料夾寫不進去，所以改存這裡）</template
          >
        </p>
        <div class="row up-line">
          <button type="button" class="btn" @click="importSave">從舊版資料夾接手存檔…</button>
        </div>
        <p class="hint">
          以前更新是解壓到新資料夾，存檔會留在舊的那個資料夾裡 ——
          資料沒有不見，指一下舊資料夾就會搬過來。之後用上面的按鈕更新，就不會再發生。
        </p>
        <p v-if="importNote" class="hint good">{{ importNote }}</p>
      </template>

      <p v-if="error" class="hint warn-text up-error">{{ error }}</p>
    </section>
  </div>
</template>

<style scoped>
.up-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding: 60px 16px;
  background: rgba(12, 18, 38, 0.55);
  overflow: auto;
}

.up {
  width: min(620px, 100%);
}

.up-group {
  margin: 14px 0 6px;
  color: var(--accent-color);
}

.up-line {
  gap: 8px;
  align-items: center;
  margin: 6px 0;
}

.up-notes {
  max-height: 260px;
  margin: 8px 0;
  padding: 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-color);
  background: var(--input-bg);
  font-family: inherit;
  font-size: var(--fs-sm);
  line-height: 1.6;
  white-space: pre-wrap;
  overflow: auto;
}

.up-done {
  margin: 10px 0;
  padding: 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--accent-color);
}

.up-done p {
  margin: 0 0 8px;
}

.up-path code {
  word-break: break-all;
}

.up-error {
  margin-top: 10px;
}
</style>
