// 校正：API 撈不到、只能玩家自己填的東西。
//
// 原則：**跟裝備有關的全部自動推導，跟裝備無關的才手填。** 手填的只剩三類，
// 而且方向不一樣 ——
//   技能      扣掉。遊戲算戰鬥力不含技能
//   師徒系統  扣掉。同上，而且沒有 API
//   活動技能  加回來。它算戰鬥力，但藏在提示框「技能」那行裡，跟著被扣掉了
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

export interface Calibration {
  skill: SkillInput
  mentor: { atk: string; bossDamage: string }
  events: EventSkill[]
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
  }
}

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
  }
}
