import type { GlobalAssumptions, LeaseOffer, OfferAnalysis, Vehicle, Warning } from '../types'
import { clamp, cumulativeSchedule, monthlyOperatingCost, presentValue } from './shared'

export function analyzeLease(offer: LeaseOffer, vehicle: Vehicle, assumptions: GlobalAssumptions): OfferAnalysis {
  const horizon = assumptions.horizonMonths
  const incentives = offer.manufacturerIncentives + offer.governmentIncentives + offer.loyaltyIncentive + offer.conquestIncentive
  const rolledFees = offer.rollFeesIntoCap ? offer.acquisitionFee + offer.docFee + offer.otherFees : 0
  const grossCapCost = offer.sellingPrice + offer.destinationCharge + offer.dealerAddOns + offer.accessories + rolledFees
  const adjustedCapCost = clamp(grossCapCost - incentives - offer.capCostReduction)
  const residualValue = offer.residualValue ?? vehicle.msrp * clamp(offer.residualPercent, 0, 100) / 100
  const depreciationPayment = (adjustedCapCost - residualValue) / Math.max(1, offer.termMonths)
  const rentCharge = (adjustedCapCost + residualValue) * clamp(offer.moneyFactor)
  const basePayment = Math.max(0, depreciationPayment + rentCharge)
  let upfrontTax = 0
  let monthlyTax = 0
  if (offer.manualTax !== undefined) upfrontTax = clamp(offer.manualTax)
  else if (offer.taxMethod === 'monthly-payment') monthlyTax = basePayment * clamp(offer.taxRate) / 100
  else if (offer.taxMethod === 'total-payments-upfront') upfrontTax = basePayment * offer.termMonths * clamp(offer.taxRate) / 100
  else if (offer.taxMethod === 'selling-price') upfrontTax = offer.sellingPrice * clamp(offer.taxRate) / 100
  const monthlyPayment = basePayment + monthlyTax
  const nonRolledFees = offer.rollFeesIntoCap ? 0 : offer.acquisitionFee + offer.docFee + offer.otherFees
  const upfrontFees = nonRolledFees + offer.registrationFee + offer.titleFee + offer.governmentFees
  const upfrontCash = offer.capCostReduction + upfrontFees + upfrontTax + offer.securityDeposit + offer.otherDueAtSigning + (offer.firstPaymentUpfront ? monthlyPayment : 0)
  const annualMiles = vehicle.expectedAnnualMileage || assumptions.annualMileage
  const allowedMiles = offer.annualMileageAllowance * offer.termMonths / 12
  const expectedMiles = annualMiles * offer.termMonths / 12
  const mileagePenalty = Math.max(0, expectedMiles - allowedMiles) * offer.excessMileageRate
  const endCharges = offer.dispositionFee + offer.expectedWear + offer.otherEndCharges + mileagePenalty
  const flows = Array.from({ length: horizon + 1 }, () => 0)
  let operatingCost = 0
  const cycleCount = assumptions.comparisonMode === 'continuous' ? Math.ceil(horizon / offer.termMonths) : 1
  for (let cycle = 0; cycle < cycleCount; cycle += 1) {
    const start = cycle * offer.termMonths
    if (start > horizon) break
    flows[start] += upfrontCash
    for (let leaseMonth = 1; leaseMonth <= offer.termMonths; leaseMonth += 1) {
      const absoluteMonth = start + leaseMonth
      if (absoluteMonth > horizon) break
      if (!(offer.firstPaymentUpfront && leaseMonth === offer.termMonths)) flows[absoluteMonth] += monthlyPayment
      if (leaseMonth === offer.termMonths) {
        flows[absoluteMonth] += endCharges - offer.securityDeposit
      }
    }
  }
  for (let month = 1; month <= horizon; month += 1) {
    const operating = monthlyOperatingCost(vehicle, assumptions, month)
    flows[month] += operating
    operatingCost += operating
  }
  const cashOutflow = flows.reduce((sum, flow) => sum + flow, 0)
  const netEconomicCost = cashOutflow
  const presentValueCost = assumptions.includeTimeValue ? presentValue(flows, assumptions.investmentReturnRate) : netEconomicCost
  const completedCycles = Math.floor(horizon / offer.termMonths)
  const rentThroughHorizon = rentCharge * Math.min(horizon, cycleCount * offer.termMonths)
  const taxesThroughHorizon = monthlyTax * Math.min(horizon, cycleCount * offer.termMonths) + upfrontTax * cycleCount
  const feesPerCycle = upfrontFees + offer.dispositionFee + offer.expectedWear + offer.otherEndCharges
  const fees = feesPerCycle * completedCycles + upfrontFees * (cycleCount - completedCycles)
  const warnings: Warning[] = []
  if (offer.capCostReduction > Math.max(3_000, vehicle.msrp * 0.10)) warnings.push({ severity: 'caution', title: 'Large lease down payment', detail: 'Cap-cost reduction lowers the displayed payment but puts more cash at risk upfront.' })
  if (offer.buyRateMoneyFactor !== undefined && offer.moneyFactor > offer.buyRateMoneyFactor + 0.0004) warnings.push({ severity: 'caution', title: 'Money-factor markup', detail: `Quoted factor is ${((offer.moneyFactor - offer.buyRateMoneyFactor) * 2400).toFixed(2)} approximate APR points above buy rate.` })
  if (annualMiles > offer.annualMileageAllowance) warnings.push({ severity: 'caution', title: 'Mileage allowance is too low', detail: `Expected use creates about ${mileagePenalty.toLocaleString('en-US', { style: 'currency', currency: 'USD' })} in end-of-lease mileage charges.` })
  if (offer.dealerAddOns > 0) warnings.push({ severity: 'review', title: 'Dealer add-ons', detail: `${offer.dealerAddOns.toLocaleString('en-US', { style: 'currency', currency: 'USD' })} may be negotiable.` })
  if (offer.docFee > 800) warnings.push({ severity: 'review', title: 'High documentation fee', detail: 'Verify this fee against local norms and competing quotes.' })
  const quoteDifference = offer.quotedPayment === undefined ? undefined : offer.quotedPayment - monthlyPayment
  if (quoteDifference !== undefined && Math.abs(quoteDifference) > Math.max(5, monthlyPayment * 0.01)) warnings.push({ severity: 'review', title: 'Dealer payment does not reconcile', detail: `Quoted payment differs by ${Math.abs(quoteDifference).toLocaleString('en-US', { style: 'currency', currency: 'USD' })}/month.` })
  if (offer.quotedAdjustedCapCost !== undefined && Math.abs(offer.quotedAdjustedCapCost - adjustedCapCost) > 5) warnings.push({ severity: 'review', title: 'Adjusted cap cost does not reconcile', detail: `Dealer cap cost differs from the entered structure by ${Math.abs(offer.quotedAdjustedCapCost - adjustedCapCost).toLocaleString('en-US', { style: 'currency', currency: 'USD' })}.` })
  const incompleteHorizon = assumptions.comparisonMode === 'simple' && horizon > offer.termMonths
  if (incompleteHorizon) warnings.push({ severity: 'review', title: 'Transportation gap', detail: `Lease ends at month ${offer.termMonths}; costs after that require another vehicle.` })
  const schedule = cumulativeSchedule(flows, () => 0, () => 0)
  const dealerDiscount = vehicle.msrp - offer.sellingPrice
  const effectiveMonthlyCost = (upfrontCash - offer.securityDeposit + monthlyPayment * (offer.termMonths - (offer.firstPaymentUpfront ? 1 : 0)) + endCharges) / offer.termMonths
  return {
    offerId: offer.id, type: 'lease', monthlyPayment, effectiveMonthlyCost, upfrontCash, cashOutflow,
    contributedTradeEquity: 0, netEconomicCost, presentValueCost, operatingCost, taxes: taxesThroughHorizon,
    fees, totalInterestOrRent: rentThroughHorizon, incentives, remainingBalance: 0, vehicleValue: 0, equity: 0,
    adjustedCapCost, residualValue, mileagePenalty, dealerDiscount,
    dealerDiscountPercent: vehicle.msrp ? dealerDiscount / vehicle.msrp * 100 : 0,
    costPerMile: netEconomicCost / Math.max(1, assumptions.annualMileage * horizon / 12), quoteDifference,
    incompleteHorizon, warnings, score: 0, scoreComponents: [], schedule,
    breakdown: {
      depreciation: Math.max(0, depreciationPayment * Math.min(horizon, cycleCount * offer.termMonths)),
      financing: rentThroughHorizon, taxes: taxesThroughHorizon, fees, operating: operatingCost,
      mileageAndWear: (mileagePenalty + offer.expectedWear) * completedCycles,
    },
    math: [
      `Adjusted cap cost = gross cap cost − incentives − cap reduction = ${adjustedCapCost.toFixed(2)}`,
      `Monthly depreciation = (adjusted cap cost − residual) ÷ term = ${depreciationPayment.toFixed(2)}`,
      `Monthly rent charge = (adjusted cap cost + residual) × money factor = ${rentCharge.toFixed(2)}`,
      `Effective monthly cost spreads nonrefundable upfront, payments, and expected end charges across the lease = ${effectiveMonthlyCost.toFixed(2)}`,
    ],
  }
}
