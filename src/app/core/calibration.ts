// 校正：API 撈不到、只能玩家自己填的東西。
//
// 原則：**跟裝備有關的全部自動推導，跟裝備無關的才手填。** 手填的分兩個方向 ——
//   技能      扣掉。遊戲算戰鬥力不含技能
//   師徒系統  扣掉。同上，而且沒有 API
//   活動技能  加回來。它算戰鬥力，但藏在提示框「技能」那行裡，跟著被扣掉了
//   可疑的結界 加回來。同上（結界核心的數值都併在「技能」那行）。照核心視窗逐條抄
//
// 女皇的祝福與 P寵套組也是「藏在技能行、要加回來」的，但 API 給得出數值，
// 不用手填 —— 見 skillAddBack.ts。
//
// 這裡沒有「直接抄［套用中的數值］」的欄位：那些總數跟裝備有關，換一件就過期，
// 而且過期了畫面上看不出來。零件都接上之後不需要它了。

import type { ManualInput } from '@/building/core/baseline'
import { getJobByName, getJobStatLabelsByName } from '@/data/jobs'

export interface SkillInput {
  mainFlat: string
  mainPercent: string
  subFlat: string
  subPercent: string
  atkFlat: string
  atkPercent: string
  damage: string
  bossDamage: string
  critDamage: string
}

export interface EventSkill {
  id: string
  name: string
  /** YYYY-MM-DD；空字串＝沒有期限。到期日當天還算，隔天失效 */
  expire: string
  atk: string
  allStat: string
  bossDamage: string
  critDamage: string
}

/**
 * 可疑的結界：核心視窗上的一條（「INT +65」「魔力 +42」「INT +22%」）。
 *
 * 照視窗原樣抄屬性名稱，不是抄「主屬／副屬」—— 核心寫的是哪個屬性就是哪個，
 * 對這個職業有沒有用由程式判斷。用主副屬分的話，核心上的屬性不是這職業的主副屬時
 * 會被錯放進去。
 */
export interface BarrierLine {
  stat: BarrierStat
  value: string
}

export const BARRIER_STATS = [
  'STR',
  'DEX',
  'INT',
  'LUK',
  '攻擊力',
  '魔力',
  'STR%',
  'DEX%',
  'INT%',
  'LUK%',
] as const
export type BarrierStat = (typeof BARRIER_STATS)[number]

/** 73097be 那一版的四格（主屬／副屬／攻擊／主屬%）。沒發佈過，只讀來轉成逐條 */
interface LegacyBarrier {
  main: string
  sub: string
  atk: string
  mainPercent: string
}

export interface Calibration {
  skill: SkillInput
  mentor: { atk: string; bossDamage: string }
  events: EventSkill[]
  /** 後來加的，舊存檔沒有 —— 讀的地方一律當成沒填 */
  barrierLines?: BarrierLine[]
  /** 舊格式，見 LegacyBarrier；讀到就轉成 barrierLines */
  barrier?: LegacyBarrier
}

export function emptyCalibration(): Calibration {
  return {
    skill: {
      mainFlat: '',
      mainPercent: '',
      subFlat: '',
      subPercent: '',
      atkFlat: '',
      atkPercent: '',
      damage: '',
      bossDamage: '',
      critDamage: '',
    },
    mentor: { atk: '', bossDamage: '' },
    events: [],
    barrierLines: [],
  }
}

/**
 * 常見的活動技能，一鍵加進清單（加進去之後跟手填的一樣，可以改、可以移除）。
 *
 * 數字抄自遊戲內技能提示框（2026-12-04，玩家截圖）。只列會進戰鬥力的四項：
 * 攻擊力／魔力、全屬性、BOSS 傷害、爆擊傷害；無視防禦、爆擊機率、一般怪傷害、HP、
 * 神秘／真實之力都不進戰鬥力。
 *
 * 期限是那一期活動的；下一期數字或日期變了，改這張表就好。
 */
export const EVENT_PRESETS: ReadonlyArray<Omit<EventSkill, 'id'> & { note: string }> = [
  {
    name: '挑戰者',
    note: '挑戰者伺服器的特殊能力，沒有期限',
    expire: '',
    atk: '80',
    allStat: '100',
    bossDamage: '70',
    critDamage: '40',
  },
  {
    name: '燃燒BEYOND',
    note: '',
    expire: '2027-04-06',
    atk: '30',
    allStat: '30',
    bossDamage: '20',
    critDamage: '',
  },
  {
    name: '訓練日記',
    note: '',
    expire: '2027-03-02',
    atk: '10',
    allStat: '10',
    bossDamage: '15',
    critDamage: '',
  },
  {
    name: 'OVERDRIVE力量提升',
    note: '',
    expire: '2026-12-15',
    atk: '',
    allStat: '',
    bossDamage: '20',
    critDamage: '',
  },
]

export function isExpired(event: EventSkill, now = new Date()): boolean {
  const text = event.expire.trim()
  if (!text) return false
  const end = new Date(`${text}T23:59:59`)
  return !Number.isNaN(end.getTime()) && end.getTime() < now.getTime()
}

const num = (text: string): number => Number(String(text ?? '').trim()) || 0

/** 還沒過期的活動技能加總。過期的留在清單裡（延長期限改個日期就回來），只是不算 */
export function activeEventTotals(events: readonly EventSkill[], now = new Date()) {
  const total = { atk: 0, allStat: 0, bossDamage: 0, critDamage: 0 }
  for (const event of events) {
    if (isExpired(event, now)) continue
    total.atk += num(event.atk)
    total.allStat += num(event.allStat)
    total.bossDamage += num(event.bossDamage)
    total.critDamage += num(event.critDamage)
  }
  return total
}

const text = (value: number): string => (value ? String(value) : '')

// ── 可疑的結界 ──

/** 這個職業看哪些屬性。認不得的職業回 null（不猜 STR／DEX） */
export interface JobStats {
  main: string
  sub: string
  secondSub: string
  magic: boolean
}

export function jobStatsOf(jobName: string): JobStats | null {
  if (!getJobByName(jobName)) return null
  const labels = getJobStatLabelsByName(jobName)
  return { ...labels, magic: labels.main === 'INT' }
}

/** 結界的逐條清單；舊格式（四格）照職業轉回屬性名稱 */
export function barrierLinesOf(calibration: Calibration, job: JobStats | null): BarrierLine[] {
  if (calibration.barrierLines) return calibration.barrierLines
  const legacy = calibration.barrier
  if (!legacy || !job) return []
  const lines: BarrierLine[] = [
    { stat: job.main as BarrierStat, value: legacy.main },
    { stat: job.sub as BarrierStat, value: legacy.sub },
    { stat: job.magic ? '魔力' : '攻擊力', value: legacy.atk },
    { stat: `${job.main}%` as BarrierStat, value: legacy.mainPercent },
  ]
  return lines.filter((line) => String(line.value).trim() !== '')
}

export type BarrierTarget = 'main' | 'sub' | 'atk' | 'mainPercent'

export interface BarrierRow {
  line: BarrierLine
  /** 算進哪一格；null＝不算，原因在 reason */
  target: BarrierTarget | null
  reason: string
}

const TARGET_LABEL: Record<BarrierTarget, string> = {
  main: '主屬',
  sub: '副屬',
  atk: '攻擊',
  mainPercent: '主屬 %',
}

/** 每一條結界算進哪裡、或為什麼不算。畫面逐條顯示，不安靜地丟掉 */
export function barrierRows(lines: readonly BarrierLine[], job: JobStats | null): BarrierRow[] {
  return lines.map((line) => {
    const row = (target: BarrierTarget | null, reason: string): BarrierRow => ({
      line,
      target,
      reason: target ? `算進${TARGET_LABEL[target]}` : reason,
    })
    if (!job) return row(null, '認不得這個職業，不算')
    if (line.stat === '攻擊力' || line.stat === '魔力') {
      const wanted = job.magic ? '魔力' : '攻擊力'
      return line.stat === wanted ? row('atk', '') : row(null, `這個職業看${wanted}，這條不算`)
    }
    if (line.stat.endsWith('%')) {
      const base = line.stat.slice(0, -1)
      if (base === job.main) return row('mainPercent', '')
      if (base === job.sub || base === job.secondSub)
        return row(null, '副屬 % 公式裡沒有這一格（還沒見過這種核心，遇到請回報）')
      return row(null, `${base} 不是這個職業的屬性，不算`)
    }
    if (line.stat === job.main) return row('main', '')
    if (line.stat === job.sub || line.stat === job.secondSub) return row('sub', '')
    return row(null, `${line.stat} 不是這個職業的屬性，不算`)
  })
}

function barrierTotals(rows: readonly BarrierRow[]): Record<BarrierTarget, number> {
  const total: Record<BarrierTarget, number> = { main: 0, sub: 0, atk: 0, mainPercent: 0 }
  for (const row of rows) if (row.target) total[row.target] += num(row.line.value)
  return total
}

/**
 * 轉成核心公式吃的輸入格式。
 * job 是這隻角色的職業 —— 結界逐條抄的是屬性名稱，要知道職業才分得出主副屬；不給就不算結界。
 */
export function toManualInput(
  calibration: Calibration,
  now = new Date(),
  job: JobStats | null = null,
): ManualInput {
  const { skill, mentor } = calibration
  const barrier = barrierTotals(barrierRows(barrierLinesOf(calibration, job), job))
  const event = activeEventTotals(calibration.events, now)
  return {
    mainSkillFlat: skill.mainFlat,
    mainSkillPercent: skill.mainPercent,
    subSkillFlat: skill.subFlat,
    subSkillPercent: skill.subPercent,
    atkSkillFlat: skill.atkFlat,
    atkSkillPercent: skill.atkPercent,
    damageSkill: skill.damage,
    bossDamageSkill: skill.bossDamage,
    critDamageSkill: skill.critDamage,
    mentorAtk: mentor.atk,
    mentorBossDmg: mentor.bossDamage,
    eventAtk: text(event.atk),
    eventAllStat: text(event.allStat),
    eventBossDmg: text(event.bossDamage),
    eventCritDmg: text(event.critDamage),
    barrierMainStat: text(barrier.main),
    barrierSubStat: text(barrier.sub),
    barrierAtk: text(barrier.atk),
    barrierMainStatPercent: text(barrier.mainPercent),
  }
}
