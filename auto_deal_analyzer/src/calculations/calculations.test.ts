import { describe, expect, it } from 'vitest'
import { analyzeOffers } from './analysis'
import { analyzeFinance, financeTax } from './finance'
import { analyzeLease } from './lease'
import { balanceAfterPayments, payment, presentValue } from './shared'
import { defaultAssumptions } from '../sampleData'
import type { FinanceOffer, LeaseOffer, Vehicle } from '../types'

const vehicle: Vehicle = {
  id: 'v', year: 2026, make: 'Test', model: 'Car', trim: 'Base', condition: 'new', msrp: 40_000,
  marketValue: 40_000, currentMileage: 0, fuelType: 'gas', mpg: 40, kwhPer100Miles: 0,
  annualDepreciationRate: 0,
}

const common = {
  id: 'o', vehicleId: 'v', name: 'Test offer', dealer: 'Dealer', selected: true, favorite: false,
  sellingPrice: 40_000, destinationCharge: 0, dealerAddOns: 0, accessories: 0, manufacturerIncentives: 0,
  governmentIncentives: 0, loyaltyIncentive: 0, conquestIncentive: 0, docFee: 0, registrationFee: 0,
  titleFee: 0, governmentFees: 0, otherFees: 0, taxRate: 0,
}

const finance: FinanceOffer = {
  ...common, type: 'finance', taxMethod: 'selling-price', downPayment: 0, tradeValue: 0, tradePayoff: 0,
  apr: 0, termMonths: 60, warranty: 0, serviceContract: 0, gapCoverage: 0,
}

const lease: LeaseOffer = {
  ...common, type: 'lease', taxMethod: 'monthly-payment', termMonths: 36, annualMileageAllowance: 12_000,
  excessMileageRate: 0.25, residualPercent: 60, moneyFactor: 0.002, capCostReduction: 0,
  acquisitionFee: 0, securityDeposit: 0, dispositionFee: 0, expectedWear: 0, otherEndCharges: 0,
  firstPaymentUpfront: true, rollFeesIntoCap: false, otherDueAtSigning: 0,
}

describe('loan calculations', () => {
  it('calculates a known amortized payment', () => {
    expect(payment(10_000, 5, 36)).toBeCloseTo(299.71, 2)
    expect(balanceAfterPayments(10_000, 5, 36, 36)).toBe(0)
  })

  it('handles zero-interest loans without division by zero', () => {
    expect(payment(12_000, 0, 24)).toBe(500)
    expect(balanceAfterPayments(12_000, 0, 24, 12)).toBe(6_000)
  })

  it('flags quote reconciliation differences and remaining payments', () => {
    const analysis = analyzeFinance({ ...finance, termMonths: 72, quotedOtd: 45_000, quotedAmountFinanced: 44_000 }, vehicle, { ...defaultAssumptions, horizonMonths: 60 })
    expect(analysis.warnings.map((warning) => warning.title)).toEqual(expect.arrayContaining([
      'Loan outlasts comparison horizon', 'Out-the-door total does not reconcile', 'Amount financed does not reconcile',
    ]))
  })

  it('separates trade contribution from cash and equity', () => {
    const analysis = analyzeFinance({ ...finance, sellingPrice: 30_000, downPayment: 4_000, tradeValue: 10_000, tradePayoff: 4_000 }, { ...vehicle, msrp: 30_000, marketValue: 30_000 }, { ...defaultAssumptions, horizonMonths: 60 })
    expect(analysis.amountFinanced).toBe(20_000)
    expect(analysis.contributedTradeEquity).toBe(6_000)
    expect(analysis.cashOutflow).toBeCloseTo(24_000, 6)
    expect(analysis.netEconomicCost).toBeCloseTo(0, 6)
  })
})

describe('tax calculations', () => {
  it('supports selling price, trade credit, rebates, and manual tax', () => {
    const base = { ...finance, sellingPrice: 40_000, tradeValue: 10_000, manufacturerIncentives: 2_000, taxRate: 10 }
    expect(financeTax({ ...base, taxMethod: 'selling-price' })).toBe(4_000)
    expect(financeTax({ ...base, taxMethod: 'minus-trade' })).toBe(3_000)
    expect(financeTax({ ...base, taxMethod: 'after-rebates' })).toBe(3_800)
    expect(financeTax({ ...base, manualTax: 1_234 })).toBe(1_234)
  })
})

describe('lease calculations', () => {
  it('uses MSRP-based residual and standard depreciation/rent formulas', () => {
    const analysis = analyzeLease({ ...lease, sellingPrice: 38_000 }, vehicle, { ...defaultAssumptions, horizonMonths: 36, comparisonMode: 'simple' })
    expect(analysis.residualValue).toBe(24_000)
    expect(analysis.adjustedCapCost).toBe(38_000)
    expect(analysis.monthlyPayment).toBeCloseTo(512.89, 2)
    expect(analysis.totalInterestOrRent).toBeCloseTo(4_464, 2)
  })

  it('counts an upfront first payment once and refunds deposits', () => {
    const analysis = analyzeLease({ ...lease, capCostReduction: 1_000, securityDeposit: 500 }, vehicle, { ...defaultAssumptions, horizonMonths: 36, comparisonMode: 'simple' })
    expect(analysis.cashOutflow).toBeCloseTo(1_000 + analysis.monthlyPayment * 36, 6)
  })

  it('adds expected excess-mileage cost', () => {
    const analysis = analyzeLease({ ...lease, annualMileageAllowance: 10_000 }, vehicle, { ...defaultAssumptions, horizonMonths: 36, annualMileage: 12_000, comparisonMode: 'simple' })
    expect(analysis.mileagePenalty).toBe(1_500)
    expect(analysis.warnings.some((warning) => warning.title.includes('Mileage'))).toBe(true)
  })

  it('models a replacement lease beyond the first term', () => {
    const simple = analyzeLease(lease, vehicle, { ...defaultAssumptions, horizonMonths: 60, comparisonMode: 'simple' })
    const continuous = analyzeLease(lease, vehicle, { ...defaultAssumptions, horizonMonths: 60, comparisonMode: 'continuous' })
    expect(simple.incompleteHorizon).toBe(true)
    expect(continuous.incompleteHorizon).toBe(false)
    expect(continuous.cashOutflow).toBeGreaterThan(simple.cashOutflow)
  })
})

describe('comparison and present value', () => {
  it('discounts later cash flows', () => {
    expect(presentValue([0, 100, 100], 12)).toBeLessThan(200)
  })

  it('scores lower-cost otherwise-identical offers higher', () => {
    const expensive = { ...finance, id: 'expensive', sellingPrice: 45_000 }
    const affordable = { ...finance, id: 'affordable', sellingPrice: 35_000 }
    const result = analyzeOffers([expensive, affordable], [vehicle], { ...defaultAssumptions, horizonMonths: 60 })
    expect(result.find((item) => item.offerId === 'affordable')!.score).toBeGreaterThan(result.find((item) => item.offerId === 'expensive')!.score)
  })
})
