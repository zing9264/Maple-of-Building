// 計算核心黃金值測試：以 fixtures/golden.json 為基準，計算核心輸出必須逐位一致。
//
// 戰鬥力公式、武器校正、float32 與萌獸終傷來自上游 centre173/MapleCombat（MIT）。
// 這份測試也是從上游帶過來的，只留 Maple of Building 還在用的那幾支模組 ——
// 上游的 Buff、實戰輸出、塔戒那幾段跟著那些模組一起拿掉了。
import { describe, expect, it } from 'vitest'
import { toFloat32 } from '@/core/float32'
import { floorPercentApplied, floorPercentOf } from '@/core/percentFloor'
import {
  overseasFamMult,
  famMultFromSources,
  guessFamSources,
  resolveFamMult,
  parseFamSources,
} from '@/core/familiar'
import { calculatePower, powerValue, type CombatPowerContext } from '@/core/combatPower'
import {
  calculateWeaponCorrectionValue,
  resolveWeaponDataKey,
  type WeaponCorrectionInput,
} from '@/core/weaponCorrection'
import { normalizeCombatCorrections, type CombatCorrectionState } from '@/core/combatCorrections'
import type { FieldValues, JobCategory, PowerResult } from '@/core/types'
import golden from './fixtures/golden.json'

interface GoldenScenario {
  name: string
  selectedJob: string
  selectedJobName: string
  inputs: Record<string, string | boolean>
  buffState: { combatCorrections?: CombatCorrectionState }
  outputs: {
    powerNoBuff: PowerResult
    resolvedWeaponKey: string
    weaponCorrectionResolved: number
    weaponCorrectionGenesis: number
  }
}

describe('百分比套用取整', () => {
  it.each([
    { base: 725, percent: 16, expected: 841 },
    { base: 100, percent: 13, expected: 113 },
    { base: 25, percent: 16, expected: 29 },
    { base: 3450, percent: 82, expected: 6279 },
  ])('floorPercentApplied($base, $percent) === $expected', ({ base, percent, expected }) => {
    expect(floorPercentApplied(base, percent)).toBe(expected)
  })

  it('非整數結果向下取整，未套用數值在取整後加入', () => {
    expect(floorPercentOf(725, 16)).toBe(116)
    expect(floorPercentApplied(101, 13)).toBe(114)
    expect(floorPercentApplied(725, 16) + 9).toBe(850)
  })
})

function buildFields(inputs: Record<string, string | boolean>): FieldValues {
  const fields: FieldValues = {}
  for (const [id, value] of Object.entries(inputs)) {
    if (typeof value === 'boolean') continue
    fields[id] = +value || 0
  }
  return fields
}

function weaponInput(s: GoldenScenario): WeaponCorrectionInput {
  const inputs = s.inputs
  return {
    weaponSet: String(inputs.weaponSet),
    flameLevel: parseInt(String(inputs.flameLevel)) || 0,
    scrollAtk: parseInt(String(inputs.scrollAtk)) || 0,
    starCount: parseInt(String(inputs.starCount)) || 0,
    currentWeaponAtk: parseInt(String(inputs.currentWeaponAtk)) || 0,
    jobCategory: s.selectedJob as JobCategory,
    isZeroJob: s.selectedJobName === '神之子',
  }
}

function combatCtx(s: GoldenScenario, useBuff: boolean): CombatPowerContext {
  const wIn = weaponInput(s)
  const resolvedKey = resolveWeaponDataKey(wIn)
  return {
    jobCategory: s.selectedJob as JobCategory,
    jobName: s.selectedJobName,
    weaponSet: String(s.inputs.weaponSet),
    genesisFinalChecked: s.inputs.genesisFinalCheck === true,
    useBuff,
    combatCorrections: normalizeCombatCorrections(s.buffState.combatCorrections),
    overseasGenesisAtkDelta:
      calculateWeaponCorrectionValue('genesis', wIn) -
      calculateWeaponCorrectionValue(resolvedKey, wIn),
    xenonPowerCoefficientRaw: String(s.inputs.adjXenonPowerCoefficient ?? ''),
    daPowerCoefficientRaw: String(s.inputs.adjDAPowerCoefficient ?? ''),
  }
}

describe('float32（Excel 式單精度模擬）', () => {
  it.each(golden.float32)('toFloat32($input) === $output', ({ input, output }) => {
    expect(toFloat32(input)).toBe(output)
  })
})

describe('萌獸終傷 float32 累加求解', () => {
  it.each(golden.familiar)('overseasFamMult($input) === $output', ({ input, output }) => {
    expect(overseasFamMult(input)).toBe(output)
  })
})

describe('萌獸終傷逐條來源（famMultFromSources / resolveFamMult）', () => {
  // 標準組成下，逐條來源結果必須與「從總值猜測組成」的 overseasFamMult 逐位一致。
  it.each([
    { sources: [20], total: 20 },
    { sources: [20, 20], total: 40 },
    { sources: [20, 20, 2], total: 42 },
    { sources: [2, 2, 2, 2], total: 8 },
    { sources: [25], total: 25 },
    { sources: [25, 25, 2, 2], total: 54 },
  ])('famMultFromSources($sources) === overseasFamMult($total)', ({ sources, total }) => {
    expect(famMultFromSources(sources)).toBe(overseasFamMult(total))
  })

  it('排序不影響結果（降冪累加）', () => {
    expect(famMultFromSources([2, 20, 20])).toBe(famMultFromSources([20, 20, 2]))
  })

  it('非標準來源也能計算（猜測器無法整除拆解）', () => {
    expect(famMultFromSources([5, 5, 5])).toBeGreaterThan(1)
    expect(Number.isFinite(famMultFromSources([5, 5, 5]))).toBe(true)
  })

  it('parseFamSources：過濾空白與非數字', () => {
    expect(parseFamSources('20,20,2')).toEqual([20, 20, 2])
    expect(parseFamSources(' 20 , , 2 ,x')).toEqual([20, 2])
    expect(parseFamSources('')).toEqual([])
    expect(parseFamSources(null)).toEqual([])
  })

  it.each([
    { total: 20, sources: [20] },
    { total: 42, sources: [20, 20, 2] },
    { total: 54, sources: [25, 25, 2, 2] },
    { total: 17, sources: [17] },
  ])('guessFamSources：總值 $total 推測為 $sources', ({ total, sources }) => {
    expect(guessFamSources(total)).toEqual(sources)
  })

  it('resolveFamMult：無來源時等同 overseasFamMult（黃金值路徑不變）', () => {
    expect(resolveFamMult(null, 42)).toBe(overseasFamMult(42))
    expect(resolveFamMult([], 42)).toBe(overseasFamMult(42))
  })

  it('resolveFamMult：有來源時直接用來源累加', () => {
    expect(resolveFamMult([20, 20, 2], 42)).toBe(famMultFromSources([20, 20, 2]))
  })

  it('resolveFamMult：buff/裝備 delta 超出逐條加總的部分併為額外一條', () => {
    // 來源加總 40，但 resolvedPct 42（多出的 2 來自 buff/delta）→ 等同 [20,20,2]
    expect(resolveFamMult([20, 20], 42)).toBe(famMultFromSources([20, 20, 2]))
  })
})

describe('黃金值情境比對（舊版 dist 實際輸出）', () => {
  const scenarios = golden.scenarios as unknown as GoldenScenario[]

  it.each(scenarios)('$name：武器攻擊校正', (s) => {
    const wIn = weaponInput(s)
    const resolvedKey = resolveWeaponDataKey(wIn)
    expect(resolvedKey).toBe(s.outputs.resolvedWeaponKey)
    expect(calculateWeaponCorrectionValue(resolvedKey, wIn)).toBe(
      s.outputs.weaponCorrectionResolved,
    )
    expect(calculateWeaponCorrectionValue('genesis', wIn)).toBe(s.outputs.weaponCorrectionGenesis)
  })

  it.each(scenarios)('$name：戰鬥力（無 Buff）', (s) => {
    const noBuff = calculatePower(buildFields(s.inputs), combatCtx(s, false), {}, {})
    expect(noBuff).toEqual(s.outputs.powerNoBuff)
  })

  it('powerValue 取代表值（range 取低）', () => {
    expect(powerValue({ type: 'single', value: 42 })).toBe(42)
    expect(powerValue({ type: 'range', high: 100, low: 90 })).toBe(90)
    expect(powerValue(null)).toBe(0)
  })
})
