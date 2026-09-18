<script setup lang="ts">
// 存檔與分享。
//
// 平常不用手動存：每次改動都自動存（桌面版寫進 mapledata.json）。
// 這張卡是給「傳給朋友」「搬到另一台電腦」用的 —— 匯出成檔案，對方匯入。
// 匯出檔只有角色資料，沒有 API Key。
import { computed, ref } from 'vue'
import pkg from '../../../package.json'
import { buildShare, parseShare, shareFileName, type ShareFile } from '../core/share'
import { onlyActiveSnapshot } from '../core/snapshots'
import { saveTextFile } from '../composables/useFileIO'
import { useGameStore } from '../stores/game'

const game = useGameStore()

const message = ref('')
const failed = ref(false)
/** 匯入時撞名：先問，不直接蓋 */
const pending = ref<ShareFile | null>(null)

const clashes = computed(() =>
  (pending.value?.characters ?? []).map((c) => c.name).filter((name) => game.characters[name]),
)

function say(text: string, bad = false): void {
  message.value = text
  failed.value = bad
}

/**
 * 範圍：
 *   current  這隻角色、只有現在這份快照 —— 傳給朋友的預設。檔案小，也不會把舊快照一起送出去
 *   full     這隻角色、所有快照 —— 自己搬家用
 *   all      全部角色、所有快照 —— 整份備份
 */
type Scope = 'current' | 'full' | 'all'

const snapshotCount = computed(() => game.active?.snapshots.length ?? 0)

async function exportCharacters(scope: Scope): Promise<void> {
  const active = game.active
  const list =
    scope === 'all'
      ? Object.values(game.characters)
      : !active
        ? []
        : scope === 'current'
          ? [onlyActiveSnapshot(active)]
          : [active]
  if (!list.length) return
  const all = scope === 'all'
  const file = buildShare(list, pkg.version)
  const label = all
    ? `全部${list.length}隻`
    : scope === 'current'
      ? `${list[0].name}-單份快照`
      : list[0].name
  const saved = await saveTextFile(shareFileName(label), JSON.stringify(file))
  if (saved) say(`已匯出 ${list.map((c) => c.name).join('、')}。檔案裡沒有 API Key，可以放心傳。`)
}

const picker = ref<HTMLInputElement | null>(null)

async function onPicked(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const chosen = input.files?.[0]
  input.value = ''
  if (!chosen) return
  const result = parseShare(await chosen.text())
  if (!result.ok) return say(result.reason, true)
  pending.value = result.file
  if (!clashes.value.length) confirmImport('replace')
}

function confirmImport(onClash: 'merge' | 'replace' = 'merge'): void {
  const file = pending.value
  if (!file) return
  const merged = onClash === 'merge' && clashes.value.length > 0
  const names = game.importCharacters(file.characters, onClash)
  pending.value = null
  say(
    merged
      ? `已把檔案裡的快照併進 ${names.join('、')}。到上面的「快照」清單切換。`
      : `已匯入 ${names.join('、')}。`,
  )
}
</script>

<template>
  <section class="card">
    <h3 class="card-title">存檔與分享</h3>
    <p class="hint">
      <b>平常不用手動存</b> —— 每次改動都會自動存檔，關掉程式再開都還在。
      下面是要傳給朋友、或搬到另一台電腦時用的。
    </p>
    <p v-if="game.lastError" class="warn">{{ game.lastError }}</p>

    <div class="share-row">
      <button
        type="button"
        class="btn"
        :disabled="!game.active"
        title="這隻角色、只有現在正在用的這一份快照。傳給朋友用這個"
        @click="exportCharacters('current')"
      >
        匯出現在這份快照
      </button>
      <button
        type="button"
        class="btn"
        :disabled="snapshotCount < 2"
        title="這隻角色的每一份快照都帶上。自己搬到另一台電腦用"
        @click="exportCharacters('full')"
      >
        這隻的全部快照（{{ snapshotCount }}）
      </button>
      <button
        type="button"
        class="btn"
        :disabled="game.names.length < 2"
        title="所有角色、所有快照。整份備份"
        @click="exportCharacters('all')"
      >
        全部角色（{{ game.names.length }}）
      </button>
      <button type="button" class="btn" @click="picker?.click()">匯入…</button>
      <input ref="picker" type="file" accept=".json,application/json" hidden @change="onPicked" />
    </div>

    <div v-if="pending && clashes.length" class="share-confirm">
      <p class="warn">
        你這邊已經有 <b>{{ clashes.join('、') }}</b
        >。要怎麼處理？
      </p>
      <div class="share-row">
        <button
          type="button"
          class="btn"
          title="檔案裡的每一份快照變成你這邊多一份快照；對方做的道具補進你的物品欄。你現在的東西都不動"
          @click="confirmImport('merge')"
        >
          併進來（多幾份快照，我的不動）
        </button>
        <button
          type="button"
          class="btn btn--sm"
          title="快照、SET、自製道具、校正全部換成檔案裡的"
          @click="confirmImport('replace')"
        >
          整隻蓋掉
        </button>
        <button type="button" class="btn btn--sm" @click="pending = null">取消</button>
      </div>
    </div>

    <p v-if="message" :class="failed ? 'warn' : 'hint'">{{ message }}</p>
    <p class="hint">
      匯出檔包含那一份（或每一份）快照的裝備、能力值、SET 與校正，加上這隻角色的自製道具，
      <b>不含 API Key</b>。對方匯入後可以直接看、直接試穿，不需要你的 Key。
      傳給朋友用「現在這份快照」就好 —— 檔案小，也不會把你舊的快照一起送出去。
    </p>
  </section>
</template>

<style scoped>
.share-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 6px 0;
}

.share-confirm {
  margin: 6px 0;
}
</style>
