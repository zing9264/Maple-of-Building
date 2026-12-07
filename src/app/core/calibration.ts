// 校正：API 撈不到、只能玩家自己填的東西。
//
// 原則：**跟裝備有關的全部自動推導，跟裝備無關的才手填。** 手填的分兩個方向 ——
//   技能      扣掉。遊戲算戰鬥力不含技能
//   師徒系統  扣掉。同上，而且沒有 API
//   活動技能  加回來。它算戰鬥力，但藏在提示框「技能」那行裡，跟著被扣掉了
//   可疑的結界 加回來。同上（結界核心的 INT／LUK／魔力／INT% 都併在「技能」那行）
//
// 女皇的祝福與 P寵套組也是「藏在技能行、要加回來」的，但 API 給得出數值，
// 不用手填 —— 見 skillAddBack.ts。
//
// 這裡沒有「直接抄［套用中的數值］」的欄位：那些總數跟裝備有關，換一件就過期，
// 而且過期了畫面上看不出來。零件都接上之後不需要它了。

import type { ManualInput } from '@/building/core/baseline'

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

/** 可疑的結界：結界核心給的數值，照核心視窗抄 */
export interface BarrierInput {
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
  barrier?: BarrierInput
}

export function emptyBarrier(): BarrierInput {
  return { main: '', sub: '', atk: '', mainPercent: '' }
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
    barrier: emptyBarrier(),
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

/** 轉成核心公式吃的輸入格式 */
export function toManualInput(calibration: Calibration, now = new Date()): ManualInput {
  const { skill, mentor } = calibration
  const barrier = calibration.barrier ?? emptyBarrier()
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
    barrierMainStat: barrier.main,
    barrierSubStat: barrier.sub,
    barrierAtk: barrier.atk,
    barrierMainStatPercent: barrier.mainPercent,
  }
}
