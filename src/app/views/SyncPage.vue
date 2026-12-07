<script setup lang="ts">
// 同步頁：主動線的第一步。
//
// 只回答三件事 —— 撈到了什麼、對不對得上、上次什麼時候 —— 再加上校正。
// 第一次打開就是兩格一顆按鈕；右邊那些卡片在同步完成之前都不出現。
//
// API 的面板值是**即時的、含同步當下身上的 buff**。我們從零件重建的值不含 buff，
// 所以面板比重建值高不一定是錯 —— 畫面上要講清楚，不能只亮一個紅字。
import { computed, ref, watch } from 'vue'
import {
  DAILY_QUOTA,
  fetchCharacter,
  getApiUsageToday,
  type FetchProgress,
} from '@/building/services/nexonApi'
import { useApiKeyStore } from '@/building/stores/apiKey'
import { tooltipView } from '@/building/core/tooltipView'
import {
  BARRIER_STATS,
  EVENT_PRESETS,
  barrierLinesOf,
  barrierRows,
  isExpired,
  jobStatsOf,
  type BarrierLine,
  type EventSkill,
  type SkillInput,
} from '../core/calibration'
import { skillAddBack } from '../core/skillAddBack'
import { equipmentDetail, setCountMismatches, soulExplainsGap, type Bucket } from '../core/detail'
import { resonanceAttack } from '../core/soul'
import { MAX_SNAPSHOTS } from '../core/snapshots'
import { formatPercent, formatPower, group } from '../core/itemView'
import { useGameStore } from '../stores/game'
import { useColumns } from '../composables/useColumns'
import SaveShareCard from '../components/SaveShareCard.vue'

const game = useGameStore()
const apiKey = useApiKeyStore()
/** 身上那一組萌獸（同步來的） */
const familiarCount = computed(() => Object.keys(game.familiarWorn).length)
const familiarFinal = computed(() => columns.familiar.value.finalDamageTotal)
const columns = useColumns()

const keyInput = ref('')
const characterName = ref(game.activeName || localStorage.getItem('mb2.lastName') || '')
const syncing = ref(false)
const progress = ref<FetchProgress | null>(null)
const errorMessage = ref('')
const usage = ref(getApiUsageToday())

const record = computed(() => game.active)
const worn = computed(() => columns.worn.value)
const canSync = computed(
  () => apiKey.hasKey && !syncing.value && Boolean(characterName.value.trim()),
)

function onSaveKey(): void {
  apiKey.set(keyInput.value)
  keyInput.value = ''
}

function formatTime(iso: string): string {
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 錯誤訊息只講「發生了什麼」，這裡補上「然後呢」 */
const errorHint = computed(() => {
  const message = errorMessage.value
  if (!message) return ''
  if (message.includes('API Key')) return 'key 貼錯了或過期了。重新申請一把，貼回上面那格。'
  if (message.includes('查無此角色'))
    return '名字要跟遊戲裡一模一樣，含大小寫。試試看直接複製遊戲裡的角色名。'
  if (message.includes('格式不正確')) return '大概有多餘的空白或特殊符號，刪掉再試。'
  if (message.includes('流量限制'))
    return '這把 key 今天的額度用完了，明天再來，或換一把。已經撈到的資料都還在。'
  return '再試一次；還是不行的話，把這行訊息留著回報。'
})

async function onSync(): Promise<void> {
  const name = characterName.value.trim()
  if (!name || syncing.value) return
  syncing.value = true
  errorMessage.value = ''
  try {
    const raw = await fetchCharacter(name, (p) => (progress.value = p))
    const before = game.characters[raw.basic.character_name]?.snapshots.length ?? 0
    characterName.value = game.applySync(raw)
    const after = game.active?.snapshots.length ?? 0
    syncOutcome.value = before === 0 ? 'first' : after > before ? 'new' : 'same'
    localStorage.setItem('mb2.lastName', characterName.value)
  } catch (error) {
    errorMessage.value = (error as Error).message
  } finally {
    syncing.value = false
    progress.value = null
    usage.value = getApiUsageToday()
  }
}

function pickCharacter(name: string): void {
  characterName.value = name
  game.setActive(name)
  syncOutcome.value = null
}

// ── 快照 ──

/** 剛剛那次同步的結果：多了一份、還是官方沒更新。切角色或切快照就不再顯示 */
const syncOutcome = ref<'first' | 'new' | 'same' | null>(null)

/** 新的在上面 */
const snapshots = computed(() =>
  [...(record.value?.snapshots ?? [])].sort((a, b) => b.since.localeCompare(a.since)),
)

function pickSnapshot(id: string): void {
  syncOutcome.value = null
  game.selectSnapshot(id)
}

// ── 對帳 ──

const panelPower = computed(() => {
  const entry = record.value?.sources.stat.find((s) => s.stat_name === '戰鬥力')
  return Number(entry?.stat_value) || 0
})
const checks = computed(() => worn.value?.checks ?? [])

/**
 * 攻擊力那一項差的剛好是靈魂武器共鳴：API 的面板有算它，遊戲的屬性視窗不一定有。
 * 不是算錯，戰鬥力也不含它，所以當成對上了，只在旁邊註明。
 */
const soulResonance = computed(() =>
  columns.soul.value ? resonanceAttack(columns.soul.value.level) : 0,
)
const soulGap = computed(() => {
  const current = worn.value
  const attack = current?.checks[2]
  if (!current || !attack || attack.ok) return false
  const totals = tooltipView(current.derived.sources, current.slots.attack).totals
  return soulExplainsGap(totals, attack.panel, soulResonance.value)
})
const isSoulGap = (index: number): boolean => index === 2 && soulGap.value

const offChecks = computed(() =>
  checks.value.filter((check, index) => !check.ok && !isSoulGap(index)),
)
const powerDiff = computed(() =>
  worn.value && panelPower.value ? worn.value.power / panelPower.value - 1 : null,
)
const powerMatches = computed(() => worn.value?.power === panelPower.value)
/**
 * 戰鬥力一模一樣，只有幾項能力值是面板比較高 —— 那幾項多的是同步當下的 buff。
 * API 的能力值是即時的（含 buff），但 API 的戰鬥力不含 buff（實測藜樂：INT、魔攻、爆傷
 * 面板都多一截，戰鬥力卻分毫不差，重建值也跟遊戲提示框的數字一樣）。這種情況算對上了。
 */
const buffOnly = computed(
  () =>
    checks.value.length > 0 &&
    powerMatches.value &&
    offChecks.value.length > 0 &&
    offChecks.value.every((check) => check.diff < 0),
)
const reconciled = computed(
  () =>
    checks.value.length > 0 && powerMatches.value && (!offChecks.value.length || buffOnly.value),
)
/** 技能那幾格填過了沒。沒填的話重建值一定比面板低，那不是 buff，是還沒填 */
const skillFilled = computed(() =>
  Object.values(record.value?.calibration.skill ?? {}).some((value) => String(value).trim() !== ''),
)
/** 技能填了、面板還是每一項都比重建值高 —— 多半是同步當下身上有 buff */
const buffSuspected = computed(
  () =>
    skillFilled.value &&
    offChecks.value.length > 0 &&
    offChecks.value.every((check) => check.diff < 0),
)

// ── 校正 ──

const calibration = computed(() => record.value?.calibration ?? null)

const SKILL_ROWS: ReadonlyArray<{ title: string; cells: Array<keyof SkillInput> }> = [
  { title: '[基本數值] 技能', cells: ['mainFlat', 'subFlat', 'atkFlat'] },
  { title: '[% 數值] 技能', cells: ['mainPercent', 'subPercent', 'atkPercent'] },
]
const SKILL_DAMAGE: Array<keyof SkillInput> = ['damage', 'bossDamage', 'critDamage']
const EVENT_FIELDS: ReadonlyArray<{
  id: 'atk' | 'allStat' | 'bossDamage' | 'critDamage'
  label: string
}> = [
  { id: 'atk', label: '攻擊力／魔力' },
  { id: 'allStat', label: '全屬性' },
  { id: 'bossDamage', label: 'BOSS 傷害 %' },
  { id: 'critDamage', label: '爆擊傷害 %' },
]

const statLabels = computed(() =>
  worn.value ? [worn.value.labels.main, worn.value.labels.sub, worn.value.labels.attack] : [],
)

// ── 可疑的結界 ──

const jobStats = computed(() => (record.value ? jobStatsOf(record.value.sources.job) : null))

// 舊存檔沒有逐條清單：補一份（舊的四格照職業轉成屬性名稱），輸入框才綁得上
watch(
  [calibration, jobStats],
  ([value, job]) => {
    if (!value || value.barrierLines) return
    value.barrierLines = barrierLinesOf(value, job)
    delete value.barrier
  },
  { immediate: true },
)

/** 每一條算進哪裡、或為什麼不算 */
const barrierView = computed(() =>
  barrierRows(calibration.value?.barrierLines ?? [], jobStats.value),
)

function addBarrierLine(): void {
  const list = calibration.value?.barrierLines
  if (!list) return
  const used = new Set(list.map((line) => line.stat))
  // 預設帶這職業還沒填過的主屬 → 副屬 → 攻擊 → 主屬 %，照核心視窗常見的順序
  const job = jobStats.value
  const order = job ? [job.main, job.sub, job.magic ? '魔力' : '攻擊力', `${job.main}%`] : ['STR']
  const stat = (order.find((name) => !used.has(name as BarrierLine['stat'])) ??
    'STR') as BarrierLine['stat']
  list.push({ stat, value: '' })
}

function removeBarrierLine(index: number): void {
  calibration.value?.barrierLines?.splice(index, 1)
}

/** 女皇的祝福、P寵套組：從 0 轉技能 API 來。null＝這份存檔沒有那份資料 */
const addBack = computed(() => skillAddBack(record.value?.sources.beginnerSkills))

function addEvent(): void {
  calibration.value?.events.push({
    id: `e${Date.now().toString(36)}`,
    name: '',
    expire: '',
    atk: '',
    allStat: '',
    bossDamage: '',
    critDamage: '',
  })
}

/** 一鍵加常見的活動技能；已經有同名的就不再加（點兩下不會變兩份） */
function addPreset(preset: (typeof EVENT_PRESETS)[number]): void {
  const list = calibration.value?.events
  if (!list || list.some((event) => event.name === preset.name)) return
  list.push({
    id: `e${Date.now().toString(36)}${list.length}`,
    name: preset.name,
    expire: preset.expire,
    atk: preset.atk,
    allStat: preset.allStat,
    bossDamage: preset.bossDamage,
    critDamage: preset.critDamage,
  })
}

const hasEvent = (name: string): boolean =>
  calibration.value?.events.some((event) => event.name === name) ?? false

function removeEvent(event: EventSkill): void {
  const list = calibration.value?.events
  if (list) list.splice(list.indexOf(event), 1)
}

// ── 逐行對照 ──

type TipKind = 'main' | 'sub' | 'attack' | 'damage' | 'bossDamage' | 'critDamage'
const TIP_KINDS: readonly TipKind[] = [
  'main',
  'sub',
  'attack',
  'damage',
  'bossDamage',
  'critDamage',
]
const tipKind = ref<TipKind>('main')
/** 傷害類在遊戲裡只有一段［套用中的數值］，沒有基本／％／未套用三段 */
const isDamageKind = computed(() => !['main', 'sub', 'attack'].includes(tipKind.value))
const tipKey = computed(() => {
  const kind = tipKind.value
  if (kind === 'main' || kind === 'sub' || kind === 'attack')
    return worn.value?.slots[kind] ?? 'str'
  return kind
})
const tipLabels = computed(() => [...statLabels.value, '傷害', 'BOSS 傷害', '爆擊傷害'])
const tip = computed(() =>
  worn.value ? tooltipView(worn.value.derived.sources, tipKey.value) : null,
)
const tipSections = computed(() => {
  if (!tip.value) return []
  const percent = { bucket: 'percent' as Bucket, rows: tip.value.percent, suffix: '%' }
  if (isDamageKind.value) return [{ head: '[套用中的數值]', ...percent }]
  return [
    { head: '[基本數值]', bucket: 'flat' as Bucket, rows: tip.value.flat, suffix: '' },
    { head: '[% 數值]', ...percent },
    { head: '[% 未套用數值]', bucket: 'noApply' as Bucket, rows: tip.value.noApply, suffix: '' },
  ]
})

/** 「裝備道具」那一行點開：哪一段的 */
const openBucket = ref<Bucket | null>(null)
const detailBucket = computed<Bucket | null>(() =>
  openBucket.value && tipSections.value.some((section) => section.bucket === openBucket.value)
    ? openBucket.value
    : null,
)
const detailLines = computed(() =>
  worn.value && detailBucket.value
    ? equipmentDetail(
        worn.value.breakdown,
        worn.value.derived.sources,
        tipKey.value,
        detailBucket.value,
      )
    : [],
)
const detailTotal = computed(
  () => Math.round(detailLines.value.reduce((sum, line) => sum + line.value, 0) * 100) / 100,
)
const detailSuffix = computed(() => (detailBucket.value === 'percent' ? '%' : ''))
const KIND_TAG = { set: '套裝', soul: '靈魂', other: '其他', item: '道具' } as const

/** 值得看一眼的：不一定是錯，但對不上的時候先從這裡找 */
const debugNotes = computed(() => {
  if (!worn.value) return []
  const notes = setCountMismatches(worn.value.breakdown)
  const suspects = worn.value.breakdown.suspectItems
  if (suspects.length) {
    notes.push(`少算的那幾件可能在這些沒收錄的道具裡：${suspects.join('、')}`)
  }
  return notes
})
</script>

<template>
  <div class="sync">
    <!-- 左：兩個輸入 -->
    <div class="sync-col">
      <section class="card">
        <h3 class="card-title">你的 API Key</h3>
        <div v-if="apiKey.hasKey" class="row">
          <span class="grow sync-mask">{{ apiKey.masked }}</span>
          <button type="button" class="btn btn--sm" @click="apiKey.clear()">換一把</button>
        </div>
        <div v-else class="row">
          <input
            v-model="keyInput"
            type="password"
            class="input grow"
            placeholder="貼在這裡"
            autocomplete="off"
            @keyup.enter="onSaveKey"
          />
          <button
            type="button"
            class="btn btn--primary"
            :disabled="!keyInput.trim()"
            @click="onSaveKey"
          >
            儲存
          </button>
        </div>
        <p class="hint">
          只存在這台電腦，不會跟存檔一起分享出去。<template v-if="!apiKey.hasKey"
            >還沒有？到 openapi.nexon.com 申請一把（MapleStory TW），大約兩分鐘。</template
          >
        </p>
        <template v-if="apiKey.hasKey">
          <div class="sync-bar-row">
            <span>今天用了</span>
            <span class="sync-bar"
              ><span :style="{ width: `${Math.min(100, (usage / DAILY_QUOTA) * 100)}%` }"></span
            ></span>
            <span class="num">{{ usage }} / {{ DAILY_QUOTA }}</span>
          </div>
          <p class="hint">同步一次用 16 次。這台電腦自己數的，別台用的不算。</p>
        </template>
      </section>

      <section class="card">
        <h3 class="card-title">角色</h3>
        <div class="row">
          <input
            v-model="characterName"
            class="input grow"
            placeholder="遊戲裡的角色名"
            :disabled="!apiKey.hasKey || syncing"
            @keyup.enter="onSync"
          />
          <button class="btn btn--primary" :disabled="!canSync" @click="onSync">
            {{ syncing ? '同步中…' : game.characters[characterName.trim()] ? '重新同步' : '同步' }}
          </button>
        </div>
        <div v-if="game.names.length" class="sync-chips">
          <span class="muted">同步過的：</span>
          <button
            v-for="name in game.names"
            :key="name"
            type="button"
            class="chip"
            :class="{ on: name === game.activeName }"
            @click="pickCharacter(name)"
          >
            {{ name }}
          </button>
        </div>
        <div v-if="progress" class="sync-bar-row">
          <span class="sync-bar"
            ><span :style="{ width: `${(progress.step / progress.total) * 100}%` }"></span
          ></span>
          <span class="num">{{ progress.step }} / {{ progress.total }}</span>
          <span>{{ progress.label }}</span>
        </div>
        <template v-else-if="record">
          <p class="hint">上次同步 {{ formatTime(record.fetchedAt) }}</p>
          <p v-if="syncOutcome === 'same'" class="warn">
            官方給的資料跟 {{ formatTime(record.dataStamp?.since ?? record.fetchedAt) }} 那份快照<b
              >一模一樣</b
            >
            —— 官方那邊還沒更新，沒有另存新的。遊戲裡剛改的（關
            buff、換裝）要過一陣子才會反映；通常登出或換頻道後等幾分鐘再同步。API
            不提供「這份資料是幾點的」，只能這樣比。
          </p>
          <p v-else-if="syncOutcome === 'new'" class="hint">
            官方的資料有變，<b>另存成一份新快照</b>（校正從上一份複製過來，技能那行記得重抄）。
          </p>

          <!-- 快照 -->
          <div class="snap">
            <div class="snap-head">
              <b>快照</b>
              <span class="hint sync-inline"
                >官方資料每變一次就多留一份，挑一份當基準。最多 {{ MAX_SNAPSHOTS }} 份</span
              >
            </div>
            <div
              v-for="entry in snapshots"
              :key="entry.id"
              class="snap-row"
              :class="{ on: entry.id === record.snapshotId }"
            >
              <button
                type="button"
                class="snap-pick"
                :title="entry.id === record.snapshotId ? '正在用這一份' : '改用這一份'"
                @click="pickSnapshot(entry.id)"
              >
                <span class="snap-dot"></span>
                <span class="snap-time">{{ formatTime(entry.since) }}</span>
                <span class="snap-power num">{{ formatPower(entry.power) }}</span>
              </button>
              <input
                class="input snap-label"
                :value="entry.label"
                placeholder="取個名字（例：無 buff）"
                @change="game.renameSnapshot(entry.id, ($event.target as HTMLInputElement).value)"
              />
              <button
                type="button"
                class="btn btn--sm"
                :disabled="entry.id === record.snapshotId"
                :title="
                  entry.id === record.snapshotId ? '正在用的這一份不能刪，先切到別份' : '刪掉這一份'
                "
                @click="game.removeSnapshot(entry.id)"
              >
                刪
              </button>
            </div>
            <p class="hint">
              校正（技能那行、師徒、活動）<b>跟著快照走</b> ——
              技能行是跟那次同步同一個時間點抄的。自製道具、SET2／3、自己做的靈魂跟著角色走，
              切快照不會動。
            </p>
          </div>
        </template>
        <div v-if="errorMessage" class="sync-error">
          <b>{{ errorMessage }}</b>
          <span>{{ errorHint }}</span>
        </div>
        <p v-if="game.lastError" class="warn">{{ game.lastError }}</p>
      </section>

      <section class="card sync-note">
        <h3 class="card-title">抄「技能」那行，跟按同步同一個時間點做</h3>
        <p class="hint">
          API 給的面板是<b>即時的</b>，同步當下身上有什麼 buff 就會一起算進去。buff
          的加成在遊戲提示框裡列在
          <b>「技能」那一行</b> —— 所以按同步的同時去抄技能那行，buff
          就跟著一起被扣掉，對帳照樣對得上 （實測帶著掉寶與爆擊 buff，六項全綠、戰鬥力差
          0）。隔一陣子才抄，buff 變了就會對不上。
        </p>
        <p class="hint">
          重新同步會換掉物品欄裡<b>帶鎖的「身上」</b>與遊戲另外兩組 preset 的道具，並把
          <b>SET1 重設成身上那套</b>。你自己的道具、SET2／3、校正、市價都不會動。
        </p>
      </section>
      <SaveShareCard />
    </div>

    <!-- 右：撈到什麼、對不對得上、校正 -->
    <div class="sync-col">
      <section v-if="!record" class="card">
        <p class="empty">還沒同步過。左邊貼上 API Key、輸入角色名，按同步。</p>
      </section>

      <template v-else>
        <section class="card">
          <div class="sync-who">
            <img v-if="record.image" :src="record.image" alt="" class="sync-avatar" />
            <div>
              <div class="sync-name">{{ record.name }}</div>
              <div class="hint sync-sub">
                {{ record.sources.job }} · Lv.{{ record.sources.level }} · {{ record.world }}
              </div>
            </div>
            <span class="grow"></span>
            <div class="sync-power">
              <span class="muted">面板戰鬥力</span>
              <b class="num">{{ formatPower(panelPower) }}</b>
            </div>
          </div>
          <div class="sync-tiles">
            <div class="sync-tile">
              <span>裝備</span><b>{{ Object.keys(record.worn).length }} 件</b>
              <small>身上＝遊戲 P{{ record.presetNo }}</small>
            </div>
            <div class="sync-tile">
              <span>另外兩組 preset</span>
              <b>{{ record.items.filter((i) => i.kind === 'preset').length }} 件不同的</b>
              <small>當一般道具進物品欄</small>
            </div>
            <div class="sync-tile">
              <span>萌獸</span><b>{{ familiarCount }} 隻上場</b>
              <small>終傷 {{ familiarFinal }}%</small>
            </div>
            <div class="sync-tile">
              <span>稱號</span><b>{{ record.sources.title?.title_name ?? '—' }}</b>
              <small>{{ record.sources.title ? '已算進基本數值' : '沒穿' }}</small>
            </div>
          </div>
          <p v-for="warning in record.warnings" :key="warning" class="warn">{{ warning }}</p>
        </section>

        <p v-if="!worn" class="warn">
          認不得這個職業（{{ record.sources.job }}），沒辦法算戰鬥力。這是職業表漏了，請回報。
        </p>

        <template v-else>
          <!-- 對帳 -->
          <section class="card" :class="reconciled ? 'sync-ok' : 'sync-off'">
            <h3 class="card-title">
              對帳
              <span class="tag" :class="reconciled ? 'tag--good' : 'tag--warn'">
                {{ reconciled ? '對上了' : '還沒對上' }}
              </span>
              <span class="hint sync-inline"
                >把撈回來的零件一件件加起來，要跟面板對得上，之後的比較才可信</span
              >
            </h3>
            <div class="sync-three">
              <div class="sync-tile">
                <span>面板說</span><b class="num">{{ formatPower(panelPower) }}</b>
              </div>
              <div class="sync-tile">
                <span>我們算出</span><b class="num">{{ formatPower(worn.power) }}</b>
              </div>
              <div class="sync-tile">
                <span>差</span>
                <b class="num" :class="worn.power === panelPower ? 'good' : 'sync-amber'">
                  {{
                    powerDiff === null
                      ? '—'
                      : worn.power === panelPower
                        ? '0'
                        : formatPercent(powerDiff)
                  }}
                </b>
              </div>
            </div>

            <div class="sync-checks">
              <div class="sync-check sync-check--head">
                <span></span><span>重建</span><span>面板</span><span>差</span>
              </div>
              <div
                v-for="(check, index) in checks"
                :key="check.label"
                class="sync-check"
                :class="{ off: !check.ok && !isSoulGap(index) && !buffOnly }"
              >
                <span>{{ check.label }}</span>
                <span class="num">{{ group(check.rebuilt) }}</span>
                <span class="num">{{ group(check.panel) }}</span>
                <span class="num">{{
                  check.ok
                    ? '✓'
                    : isSoulGap(index)
                      ? '✓ 靈魂'
                      : buffOnly
                        ? `✓ buff +${group(Math.abs(check.diff))}`
                        : `${check.diff > 0 ? '+' : '−'}${group(Math.abs(check.diff))}`
                }}</span>
              </div>
            </div>

            <p v-if="soulGap" class="hint">
              攻擊力那一列：API 面板比重建值多的部分，剛好是<b
                >靈魂武器共鳴的 +{{ soulResonance }}</b
              >。API 的面板有把它算進去，遊戲的屬性視窗不一定有 ——
              以遊戲畫面為準，我們的重建值跟遊戲一樣。戰鬥力不含它，不影響結果。
            </p>

            <p v-if="offChecks.length && !skillFilled" class="warn">
              重建值比面板低 —— <b>下面「技能那一行」還沒填</b>。遊戲的面板含技能，填了才拼得回去。
            </p>
            <p v-else-if="buffOnly" class="hint">
              <b>對上了。</b>{{ offChecks.map((check) => check.label.split('（')[0]).join('、') }}
              那幾列是 API 面板比較高 —— 同步當下身上有 buff，API 的能力值會把它算進去， 但 API
              的戰鬥力不含
              buff，而戰鬥力跟我們算的一模一樣。重建值就是遊戲提示框裡的數字，以它為準。
            </p>
            <p v-else-if="buffSuspected" class="warn">
              面板每一項都比重建值<b>高</b> —— 多半是同步當下身上有 buff。把 buff
              關掉再同步一次；還是不一樣，才是有來源沒算到。
            </p>
            <p v-else-if="offChecks.length" class="hint">
              黃色那幾列就是差在哪。重建值比面板<b>低</b>，通常是下面「技能」還沒填；比面板<b>高</b>，是有來源算重複了
              —— 到下面的逐行對照找是哪一行。
            </p>
          </section>

          <!-- 校正 -->
          <section v-if="calibration" class="card">
            <h3 class="card-title">
              校正
              <span class="hint sync-inline"
                >跟裝備有關的全部自動推導（換裝不會過期），跟裝備無關的才請你填。跟著這隻角色存</span
              >
            </h3>

            <div class="sync-block sync-block--must">
              <div class="sync-block-head">
                <span class="tag tag--warn">要填 · 扣掉</span>
                <b>技能那一行</b>
                <span class="hint sync-inline"
                  >遊戲算戰鬥力不含技能。每張提示框只抄「技能」那行</span
                >
              </div>
              <div class="sync-table">
                <span></span>
                <span v-for="label in statLabels" :key="label" class="sync-th">{{ label }}</span>
                <template v-for="row in SKILL_ROWS" :key="row.title">
                  <span class="sync-rh">{{ row.title }}</span>
                  <input
                    v-for="id in row.cells"
                    :key="id"
                    v-model="calibration.skill[id]"
                    class="input sync-cell"
                    inputmode="decimal"
                    placeholder="沒有就留空"
                  />
                </template>
              </div>
              <div class="sync-table">
                <span></span>
                <span class="sync-th">傷害</span><span class="sync-th">BOSS 傷害</span
                ><span class="sync-th">爆擊傷害</span>
                <span class="sync-rh">[套用中的數值] 技能</span>
                <input
                  v-for="id in SKILL_DAMAGE"
                  :key="id"
                  v-model="calibration.skill[id]"
                  class="input sync-cell"
                  inputmode="decimal"
                  placeholder="沒有就留空"
                />
              </div>
            </div>

            <div class="sync-block sync-block--must">
              <div class="sync-block-head">
                <span class="tag tag--warn">要填 · 扣掉</span>
                <b>師徒系統</b>
                <span class="hint sync-inline"
                  >戰鬥力也不含它，而且沒有 API。提示框裡自己一行，照抄</span
                >
              </div>
              <div class="sync-table">
                <span></span><span class="sync-th">攻擊力／魔力</span
                ><span class="sync-th">BOSS 傷害 %</span><span></span>
                <span class="sync-rh">師徒系統</span>
                <input
                  v-model="calibration.mentor.atk"
                  class="input sync-cell"
                  inputmode="decimal"
                  placeholder="沒有就留空"
                />
                <input
                  v-model="calibration.mentor.bossDamage"
                  class="input sync-cell"
                  inputmode="decimal"
                  placeholder="沒有就留空"
                />
                <span></span>
              </div>
            </div>

            <div class="sync-block sync-block--add">
              <div class="sync-block-head">
                <span class="tag tag--accent">有才填 · 加回來</span>
                <b>活動技能</b>
                <span class="hint sync-inline"
                  >它算戰鬥力，但藏在「技能」那行裡跟著被扣了，所以要單獨加回來</span
                >
                <span class="grow"></span>
                <button type="button" class="btn btn--sm" @click="addEvent">＋ 加一個</button>
              </div>
              <div class="row sync-presets">
                <span class="hint sync-inline">常見的，點一下加入：</span>
                <button
                  v-for="preset in EVENT_PRESETS"
                  :key="preset.name"
                  type="button"
                  class="chip"
                  :disabled="hasEvent(preset.name)"
                  :title="preset.note || undefined"
                  @click="addPreset(preset)"
                >
                  {{ hasEvent(preset.name) ? '✓ ' : '＋ ' }}{{ preset.name }}
                </button>
              </div>
              <p v-if="!calibration.events.length" class="hint">沒有就不用填。</p>
              <div
                v-for="event in calibration.events"
                :key="event.id"
                class="sync-event"
                :class="{ expired: isExpired(event) }"
              >
                <div class="row">
                  <input
                    v-model="event.name"
                    class="input grow"
                    placeholder="名字（例：特別課程）"
                  />
                  <label class="sync-date"
                    >到期日 <input v-model="event.expire" type="date" class="input"
                  /></label>
                  <span v-if="isExpired(event)" class="tag tag--warn">已過期，不算</span>
                  <button type="button" class="btn btn--sm" @click="removeEvent(event)">
                    移除
                  </button>
                </div>
                <div class="sync-event-fields">
                  <label v-for="field in EVENT_FIELDS" :key="field.id">
                    <span class="sync-th">{{ field.label }}</span>
                    <input
                      v-model="event[field.id]"
                      class="input sync-cell"
                      inputmode="decimal"
                      placeholder="—"
                    />
                  </label>
                </div>
              </div>
              <p class="hint">
                到期日過了就自動不算，不用記得回來清。無視防禦、一般怪傷害不進戰鬥力，不用填。
                到期那天遊戲裡「技能」那行也會變，上面的對帳會翻黃提醒你重抄。
              </p>
            </div>

            <div v-if="calibration.barrierLines" class="sync-block sync-block--add">
              <div class="sync-block-head">
                <span class="tag tag--accent">有才填 · 加回來</span>
                <b>可疑的結界</b>
                <span class="hint sync-inline"
                  >結界核心的數值也併在「技能」那行裡，但算戰鬥力。照「結界核心」視窗一條一條抄</span
                >
                <span class="grow"></span>
                <button type="button" class="btn btn--sm" @click="addBarrierLine">＋ 加一條</button>
              </div>
              <p v-if="!calibration.barrierLines.length" class="hint">沒有就不用填。</p>
              <div
                v-for="(row, index) in barrierView"
                :key="index"
                class="row sync-barrier"
                :class="{ 'sync-barrier--off': !row.target }"
              >
                <select
                  v-model="calibration.barrierLines[index].stat"
                  class="input sync-barrier-stat"
                >
                  <option v-for="stat in BARRIER_STATS" :key="stat" :value="stat">
                    {{ stat }}
                  </option>
                </select>
                <span>+</span>
                <input
                  v-model="calibration.barrierLines[index].value"
                  class="input sync-cell sync-barrier-value"
                  inputmode="decimal"
                  placeholder="數值"
                />
                <span class="hint sync-inline grow">{{ row.reason }}</span>
                <button type="button" class="btn btn--sm" @click="removeBarrierLine(index)">
                  移除
                </button>
              </div>
            </div>

            <div class="sync-block">
              <div class="sync-block-head">
                <span class="tag">自動 · 加回來</span>
                <b>女皇的祝福、P寵套組</b>
                <span class="hint sync-inline"
                  >一樣藏在「技能」那行裡、要算戰鬥力，但 API 撈得到，不用填</span
                >
              </div>
              <p v-if="!addBack" class="hint">
                這份存檔還沒有技能資料，目前兩項都當 0。<b>重新同步</b>一次就會自動帶入。
              </p>
              <ul v-else class="hint sync-auto">
                <li>
                  {{ addBack.empressFrom || '女皇的祝福' }}：<b>{{
                    addBack.empress ? `攻擊力／魔力 +${addBack.empress}` : '沒有（0 級）'
                  }}</b>
                  <span v-if="addBack.empressFrom" class="sync-inline">
                    （跟精靈的祝福只取較高的那個）</span
                  >
                </li>
                <li>
                  P寵套組（滴答滴答童話時間）：<b>{{
                    addBack.petSet
                      ? `${addBack.petSetFrom.join('＋')} → 攻擊力／魔力 +${addBack.petSet}`
                      : '沒有'
                  }}</b>
                </li>
              </ul>
            </div>

            <!-- 逐行對照 -->
            <div v-if="tip" class="sync-block">
              <div class="sync-block-head">
                <b>逐行對照</b>
                <span class="hint sync-inline"
                  >排得跟遊戲提示框一樣。滑鼠移到屬性視窗的數字上，一行一行對</span
                >
                <span class="grow"></span>
                <button
                  v-for="(kind, index) in TIP_KINDS"
                  :key="kind"
                  type="button"
                  class="chip"
                  :class="{ on: tipKind === kind }"
                  @click="tipKind = kind"
                >
                  {{ tipLabels[index] }}
                </button>
              </div>
              <div class="sync-tip">
                <div v-if="!isDamageKind" class="sync-tip-sec">
                  <div class="sync-tip-head">[套用中的數值]</div>
                  <div class="sync-tip-row">
                    <span>基本數值</span><b class="num">{{ group(tip.totals.flat) }}</b>
                  </div>
                  <div class="sync-tip-row">
                    <span>% 數值</span><b class="num">{{ group(tip.totals.percent) }}%</b>
                  </div>
                  <div class="sync-tip-row">
                    <span>% 未套用數值</span><b class="num">{{ group(tip.totals.noApply) }}</b>
                  </div>
                </div>
                <div v-for="section in tipSections" :key="section.head" class="sync-tip-sec">
                  <div class="sync-tip-head">{{ section.head }}</div>
                  <div v-if="!section.rows.length" class="sync-tip-row muted">（沒有）</div>
                  <template v-for="row in section.rows" :key="row.label">
                    <button
                      v-if="row.label === '裝備道具'"
                      type="button"
                      class="sync-tip-row sync-tip-open"
                      :class="{ on: detailBucket === section.bucket }"
                      title="點開看每一件裝備、每一組套裝各貢獻多少"
                      @click="openBucket = detailBucket === section.bucket ? null : section.bucket"
                    >
                      <span>{{ row.label }} {{ detailBucket === section.bucket ? '▾' : '▸' }}</span>
                      <b class="num">{{ group(row.value) }}{{ section.suffix }}</b>
                      <small>自動</small>
                    </button>
                    <div v-else class="sync-tip-row" :class="{ manual: row.manual }">
                      <span>{{ row.label }}</span>
                      <b class="num">{{ group(row.value) }}{{ section.suffix }}</b>
                      <small>{{ row.manual ? '你填的' : '自動' }}</small>
                    </div>
                  </template>
                  <div v-if="isDamageKind" class="sync-tip-row sync-tip-sum">
                    <span>合計</span><b class="num">{{ group(tip.totals.percent) }}%</b
                    ><small></small>
                  </div>
                </div>
              </div>

              <!-- 裝備道具攤開 -->
              <div v-if="detailBucket" class="sync-detail">
                <div class="sync-detail-head">
                  <b>「裝備道具」攤開</b>
                  <span class="hint sync-inline">
                    {{ tipLabels[TIP_KINDS.indexOf(tipKind)] }} ·
                    {{ tipSections.find((section) => section.bucket === detailBucket)?.head }}
                  </span>
                  <span class="grow"></span>
                  <b class="num">{{ group(detailTotal) }}{{ detailSuffix }}</b>
                </div>
                <div v-if="!detailLines.length" class="hint">這一段沒有任何裝備來源。</div>
                <div
                  v-for="line in detailLines"
                  :key="line.kind + line.label"
                  class="sync-detail-row"
                >
                  <span class="tag" :class="'sync-kind--' + line.kind">{{
                    KIND_TAG[line.kind]
                  }}</span>
                  <span class="sync-detail-name">
                    {{ line.label }}
                    <small v-if="line.detail">{{ line.detail }}</small>
                  </span>
                  <span class="sync-detail-layers">{{ line.layers }}</span>
                  <b class="num">{{ group(line.value) }}{{ detailSuffix }}</b>
                </div>
              </div>
              <p v-else class="hint">
                點「裝備道具
                ▸」那一行，可以攤開看每一件裝備、每一組套裝、靈魂、寵物、時裝各貢獻多少。
              </p>

              <p v-for="note in debugNotes" :key="note" class="hint sync-debug">{{ note }}</p>
              <p v-if="worn.derived.unrecognized.length" class="warn">
                有看不懂而沒算進去的：{{ worn.derived.unrecognized.join('、') }}
              </p>
            </div>
          </section>
        </template>
      </template>
    </div>
  </div>
</template>

<style scoped>
.sync {
  display: grid;
  grid-template-columns: minmax(280px, 360px) minmax(0, 1fr);
  gap: var(--space-5);
  align-items: start;
}

@media (max-width: 1150px) {
  .sync {
    grid-template-columns: minmax(0, 1fr);
  }
}

.sync-col {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
  min-width: 0;
}

.sync-mask {
  letter-spacing: 1px;
  opacity: 0.8;
  overflow: hidden;
  text-overflow: ellipsis;
}

.sync-bar-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
  font-size: var(--fs-sm);
  color: var(--muted-color);
}

.sync-bar {
  position: relative;
  flex: 1 1 auto;
  height: 5px;
  border-radius: 999px;
  background: rgba(27, 37, 66, 0.7);
  overflow: hidden;
}

.sync-bar > span {
  position: absolute;
  inset: 0 auto 0 0;
  border-radius: 999px;
  background: var(--accent-color);
}

.sync-chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  margin-top: 8px;
  font-size: var(--fs-sm);
}

.snap {
  margin-top: 8px;
  display: grid;
  gap: 3px;
}

.snap-head {
  display: flex;
  align-items: baseline;
  gap: 6px;
  flex-wrap: wrap;
}

.snap-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 4px;
  padding: 2px 3px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
}

.snap-row.on {
  border-color: var(--accent-color);
  background: rgba(127, 183, 236, 0.14);
}

.snap-pick {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 2px 4px;
  border: 0;
  background: none;
  color: var(--text-color);
  font: inherit;
  font-size: var(--fs-sm);
  cursor: pointer;
}

.snap-dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  border: 1px solid var(--muted-color);
}

.snap-row.on .snap-dot {
  border-color: var(--accent-color);
  background: var(--accent-color);
}

.snap-power {
  color: var(--muted-color);
}

.snap-label {
  min-width: 0;
  height: 22px;
  font-size: var(--fs-sm);
}

.sync-error {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin-top: 8px;
  padding: 7px 9px;
  border-radius: var(--radius-sm);
  border: 1px solid rgba(226, 138, 138, 0.45);
  border-left: 3px solid var(--bad-color);
  background: var(--sunken-bg);
  font-size: var(--fs-sm);
  line-height: 1.5;
}

.sync-error b {
  color: var(--bad-color);
}

.sync-note {
  border-color: rgba(226, 176, 106, 0.45);
  background: rgba(226, 176, 106, 0.1);
}

.sync-who {
  display: flex;
  align-items: center;
  gap: 12px;
}

.sync-avatar {
  width: 64px;
  height: 64px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  background: linear-gradient(180deg, rgba(255, 240, 248, 0.16), rgba(127, 183, 236, 0.08));
  object-fit: contain;
  image-rendering: pixelated;
}

.sync-name {
  font-size: var(--fs-lg);
  font-weight: 700;
}

.sync-sub,
.sync-inline {
  margin: 0;
}

.sync-inline {
  font-weight: 400;
}

.sync-power {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  font-size: var(--fs-sm);
}

.sync-power b {
  font-size: 16px;
}

.sync-tiles,
.sync-three {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
  margin-top: 10px;
}

.sync-three {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  margin-top: 0;
}

.sync-tile {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 7px 9px;
  border-radius: var(--radius-sm);
  background: var(--sunken-bg);
  border: 1px solid var(--border-soft);
  min-width: 0;
}

.sync-tile > span,
.sync-tile > small {
  font-size: 10px;
  color: var(--muted-color);
}

.sync-tile > b {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sync-ok {
  border-color: rgba(94, 196, 111, 0.4);
}

.sync-off {
  border-color: rgba(226, 176, 106, 0.45);
}

.sync-amber {
  color: var(--warn-color);
}

.sync-checks {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-top: 10px;
}

.sync-check {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 96px 96px 76px;
  gap: 8px;
  padding: 3px 6px;
  border-radius: 5px;
  font-size: var(--fs-sm);
}

.sync-check > span:not(:first-child) {
  text-align: right;
}

.sync-check--head {
  font-size: 10px;
  color: var(--faint-color);
}

.sync-check.off {
  background: rgba(226, 176, 106, 0.14);
  color: var(--warn-color);
}

.sync-check:not(.off):not(.sync-check--head) > span:last-child {
  color: var(--good-color);
  font-weight: 700;
}

.sync-block {
  margin-top: 8px;
  padding: 9px 10px;
  border-radius: 8px;
  background: var(--sunken-bg);
  border: 1px solid var(--border-soft);
}

.sync-block--must {
  border-color: rgba(226, 176, 106, 0.5);
}

.sync-block--add {
  border-color: rgba(127, 183, 236, 0.45);
}

.sync-block-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
}

.sync-table {
  display: grid;
  grid-template-columns: 132px repeat(3, minmax(0, 1fr));
  gap: 5px 8px;
  align-items: center;
  margin-top: 8px;
}

.sync-barrier {
  margin-top: 6px;
  gap: 8px;
}

.sync-barrier-stat {
  width: 96px;
}

.sync-barrier-value {
  width: 90px;
}

.sync-barrier--off .sync-inline {
  color: var(--warn-color);
}

.sync-auto {
  margin: 6px 0 0;
  padding-left: 18px;
}

.sync-th {
  font-size: 10px;
  text-align: center;
  color: var(--muted-color);
}

.sync-rh {
  font-size: var(--fs-sm);
  color: var(--muted-color);
}

.sync-cell {
  width: 100%;
  text-align: right;
}

.sync-event {
  margin-top: 8px;
  padding: 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-soft);
}

.sync-event.expired .sync-event-fields {
  opacity: 0.4;
}

.sync-event-fields {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  margin-top: 6px;
}

.sync-event-fields label {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.sync-date {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-sm);
  white-space: nowrap;
}

.sync-tip {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  gap: 8px;
  margin-top: 8px;
}

.sync-tip-sec {
  padding: 7px 9px;
  border-radius: var(--radius-sm);
  background: rgba(30, 34, 52, 0.95);
  border: 1px solid rgba(220, 232, 255, 0.18);
  font-size: var(--fs-sm);
  line-height: 1.6;
}

.sync-tip-head {
  color: #c9a227;
  margin-bottom: 2px;
}

.sync-tip-row {
  display: flex;
  align-items: baseline;
  gap: 6px;
  padding: 0 3px;
  border-radius: 3px;
}

.sync-tip-row > span {
  flex: 1 1 auto;
  min-width: 0;
}

.sync-tip-row > small {
  width: 36px;
  text-align: right;
  font-size: 9px;
  color: var(--good-color);
}

.sync-tip-row.manual {
  background: rgba(226, 176, 106, 0.18);
}

.sync-tip-row.manual > small {
  color: var(--warn-color);
}

.sync-tip-open {
  width: 100%;
  border: 0;
  background: rgba(127, 183, 236, 0.12);
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.sync-tip-open:hover,
.sync-tip-open.on {
  background: rgba(127, 183, 236, 0.28);
}

.sync-tip-sum {
  margin-top: 3px;
  border-top: 1px solid rgba(220, 232, 255, 0.18);
  border-radius: 0;
}

.sync-detail {
  margin-top: 8px;
  padding: 7px 9px;
  border-radius: var(--radius-sm);
  background: rgba(30, 34, 52, 0.95);
  border: 1px solid rgba(127, 183, 236, 0.4);
  font-size: var(--fs-sm);
}

.sync-detail-head {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin-bottom: 4px;
}

.sync-detail-row {
  display: grid;
  grid-template-columns: 34px minmax(0, 1.2fr) minmax(0, 1.6fr) 64px;
  align-items: baseline;
  gap: 6px;
  padding: 1px 3px;
  line-height: 1.6;
}

.sync-detail-row:nth-child(even) {
  background: rgba(220, 232, 255, 0.05);
}

.sync-detail-row > b {
  text-align: right;
}

.sync-detail-name > small,
.sync-detail-layers {
  color: var(--muted-color);
  font-size: 10px;
}

.sync-kind--set {
  color: #e2b06a;
}

.sync-kind--soul {
  color: #d59cf0;
}

.sync-debug {
  margin-top: 6px;
}

.sync-fam-title {
  margin: 0;
}
.sync-presets {
  flex-wrap: wrap;
  gap: 6px;
  margin: 4px 0 8px;
}
</style>
