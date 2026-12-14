import type { GlobalAssumptions, MonthlyPoint, Vehicle } from '../types'

export const clamp = (value: number, min = 0, max = Number.POSITIVE_INFINITY) =>
  Math.min(max, Math.max(min, Number.isFinite(value) ? value : 0))

export function payment(principal: number, annualRatePercent: number, months: number): number {
  const p = clamp(principal)
  const n = Math.max(1, Math.round(months))
  const rate = clamp(annualRatePercent) / 1_200
  if (rate === 0) return p / n
  return p * rate / (1 - (1 + rate) ** -n)
}

export function balanceAfterPayments(principal: number, annualRatePercent: number, term: number, paid: number): number {
  const p = clamp(principal)
  const n = Math.max(1, Math.round(term))
  const k = clamp(Math.round(paid), 0, n)
  if (k >= n) return 0
  const rate = clamp(annualRatePercent) / 1_200
  if (rate === 0) return p * (1 - k / n)
  const monthly = payment(p, annualRatePercent, n)
  return Math.max(0, p * (1 + rate) ** k - monthly * (((1 + rate) ** k - 1) / rate))
}

export function vehicleValue(vehicle: Vehicle, month: number, selectedHorizon: number): number {
  if (vehicle.resaleValueOverride !== undefined && vehicle.resaleValueOverride >= 0 && month === selectedHorizon) {
    return vehicle.resaleValueOverride
  }
  const startingValue = vehicle.marketValue || vehicle.msrp
  return startingValue * (1 - clamp(vehicle.annualDepreciationRate, 0, 60) / 100) ** (month / 12)
}

export function monthlyOperatingCost(vehicle: Vehicle, assumptions: GlobalAssumptions, month: number): number {
  if (!assumptions.includeOperatingCosts) return 0
  const inflation = (1 + clamp(assumptions.inflationRate) / 100) ** (month / 12)
  const miles = (vehicle.expectedAnnualMileage || assumptions.annualMileage) / 12
  let energy = 0
  if (vehicle.fuelType === 'electric') {
    energy = miles * (vehicle.kwhPer100Miles / 100) * assumptions.electricityPrice
  } else if (vehicle.mpg > 0) {
    energy = (miles / vehicle.mpg) * assumptions.fuelPrice
  }
  const fixed = (assumptions.insuranceAnnual + assumptions.maintenanceAnnual + assumptions.repairsAnnual +
    assumptions.tiresAnnual + assumptions.registrationAnnual) / 12
  return (energy + fixed) * inflation
}

export function presentValue(flows: number[], annualRatePercent: number): number {
  const monthlyRate = clamp(annualRatePercent) / 1_200
  return flows.reduce((total, flow, month) => total + flow / (1 + monthlyRate) ** month, 0)
}

export function cumulativeSchedule(
  flows: number[],
  balanceAt: (month: number) => number,
  valueAt: (month: number) => number,
  terminalContribution = 0,
): MonthlyPoint[] {
  let cumulative = terminalContribution
  return flows.map((cashFlow, month) => {
    cumulative += cashFlow
    const remainingBalance = balanceAt(month)
    const value = valueAt(month)
    return {
      month,
      cashFlow,
      cumulativeCash: cumulative,
      remainingBalance,
      vehicleValue: value,
      netCost: cumulative - (value - remainingBalance),
    }
  })
}

