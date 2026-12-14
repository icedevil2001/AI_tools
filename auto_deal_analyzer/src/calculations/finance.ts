import type { FinanceOffer, GlobalAssumptions, OfferAnalysis, Vehicle, Warning } from '../types'
import { balanceAfterPayments, clamp, cumulativeSchedule, monthlyOperatingCost, payment, presentValue, vehicleValue } from './shared'

export function financeTax(offer: FinanceOffer): number {
  if (offer.manualTax !== undefined) return clamp(offer.manualTax)
  const extras = offer.destinationCharge + offer.dealerAddOns + offer.accessories + offer.warranty + offer.serviceContract + offer.gapCoverage
  let taxable = offer.sellingPrice + extras
  if (offer.taxMethod === 'minus-trade') taxable -= offer.tradeValue
  if (offer.taxMethod === 'after-rebates') taxable -= offer.manufacturerIncentives + offer.governmentIncentives + offer.loyaltyIncentive + offer.conquestIncentive
  return clamp(taxable) * clamp(offer.taxRate) / 100
}

export function analyzeFinance(offer: FinanceOffer, vehicle: Vehicle, assumptions: GlobalAssumptions): OfferAnalysis {
  const horizon = assumptions.horizonMonths
  const incentives = offer.manufacturerIncentives + offer.governmentIncentives + offer.loyaltyIncentive + offer.conquestIncentive
  const productCosts = offer.destinationCharge + offer.dealerAddOns + offer.accessories + offer.warranty + offer.serviceContract + offer.gapCoverage
  const taxes = financeTax(offer)
  const fees = offer.docFee + offer.registrationFee + offer.titleFee + offer.governmentFees + offer.otherFees
  const outTheDoor = offer.sellingPrice + productCosts - incentives + taxes + fees
  const tradeEquity = offer.tradeValue - offer.tradePayoff
  const contributedTradeEquity = Math.max(0, tradeEquity)
  const amountFinanced = clamp(outTheDoor - offer.downPayment - tradeEquity)
  const monthlyPayment = payment(amountFinanced, offer.apr, offer.termMonths)
  const paidMonths = Math.min(horizon, offer.termMonths)
  const remainingBalance = balanceAfterPayments(amountFinanced, offer.apr, offer.termMonths, paidMonths)
  const endVehicleValue = vehicleValue(vehicle, horizon, horizon)
  const equity = endVehicleValue - remainingBalance
  const flows = Array.from({ length: horizon + 1 }, () => 0)
  flows[0] = clamp(offer.downPayment)
  let operatingCost = 0
  for (let month = 1; month <= horizon; month += 1) {
    if (month <= offer.termMonths) flows[month] += monthlyPayment
    const operating = monthlyOperatingCost(vehicle, assumptions, month)
    flows[month] += operating
    operatingCost += operating
  }
  const cashOutflow = flows.reduce((sum, flow) => sum + flow, 0)
  const netEconomicCost = cashOutflow + contributedTradeEquity - equity
  const pvFlows = [...flows]
  pvFlows[0] += contributedTradeEquity
  pvFlows[horizon] -= equity
  const presentValueCost = assumptions.includeTimeValue
    ? presentValue(pvFlows, assumptions.investmentReturnRate)
    : netEconomicCost
  const totalPayments = monthlyPayment * offer.termMonths
  const totalInterest = Math.max(0, totalPayments - amountFinanced)
  const interestThroughHorizon = Math.max(0, monthlyPayment * paidMonths - (amountFinanced - remainingBalance))
  const warnings: Warning[] = []
  if (offer.termMonths >= 84) warnings.push({ severity: 'caution', title: 'Long loan term', detail: `${offer.termMonths} months can keep you in negative equity longer.` })
  if (offer.termMonths > horizon) warnings.push({ severity: 'review', title: 'Loan outlasts comparison horizon', detail: `${offer.termMonths - horizon} months of scheduled payments remain after the selected horizon.` })
  if (tradeEquity < 0) warnings.push({ severity: 'caution', title: 'Negative trade equity', detail: `${Math.abs(tradeEquity).toLocaleString('en-US', { style: 'currency', currency: 'USD' })} is rolled into this deal.` })
  if (offer.dealerAddOns > 0) warnings.push({ severity: 'review', title: 'Dealer add-ons', detail: `${offer.dealerAddOns.toLocaleString('en-US', { style: 'currency', currency: 'USD' })} may be negotiable.` })
  if (offer.docFee > 800) warnings.push({ severity: 'review', title: 'High documentation fee', detail: 'Verify this fee against local norms and competing quotes.' })
  if (offer.preapprovedApr !== undefined && offer.apr > offer.preapprovedApr + 1) warnings.push({ severity: 'caution', title: 'APR markup', detail: `Dealer APR is ${(offer.apr - offer.preapprovedApr).toFixed(2)} points above your pre-approval.` })
  if (equity < 0) warnings.push({ severity: 'caution', title: 'Projected negative equity', detail: `Balance exceeds estimated value by ${Math.abs(equity).toLocaleString('en-US', { style: 'currency', currency: 'USD' })} at month ${horizon}.` })
  const quoteDifference = offer.quotedPayment === undefined ? undefined : offer.quotedPayment - monthlyPayment
  if (quoteDifference !== undefined && Math.abs(quoteDifference) > Math.max(5, monthlyPayment * 0.01)) warnings.push({ severity: 'review', title: 'Dealer payment does not reconcile', detail: `Quoted payment differs by ${Math.abs(quoteDifference).toLocaleString('en-US', { style: 'currency', currency: 'USD' })}/month.` })
  if (offer.quotedOtd !== undefined && Math.abs(offer.quotedOtd - outTheDoor) > 5) warnings.push({ severity: 'review', title: 'Out-the-door total does not reconcile', detail: `Dealer OTD differs from the entered structure by ${Math.abs(offer.quotedOtd - outTheDoor).toLocaleString('en-US', { style: 'currency', currency: 'USD' })}.` })
  if (offer.quotedAmountFinanced !== undefined && Math.abs(offer.quotedAmountFinanced - amountFinanced) > 5) warnings.push({ severity: 'review', title: 'Amount financed does not reconcile', detail: `Quoted principal differs by ${Math.abs(offer.quotedAmountFinanced - amountFinanced).toLocaleString('en-US', { style: 'currency', currency: 'USD' })}.` })
  const schedule = cumulativeSchedule(
    flows,
    (month) => balanceAfterPayments(amountFinanced, offer.apr, offer.termMonths, Math.min(month, offer.termMonths)),
    (month) => vehicleValue(vehicle, month, horizon),
    contributedTradeEquity,
  )
  const dealerDiscount = vehicle.msrp - offer.sellingPrice
  const depreciation = Math.max(0, (offer.sellingPrice + productCosts - incentives) - endVehicleValue)
  return {
    offerId: offer.id, type: 'finance', monthlyPayment, effectiveMonthlyCost: netEconomicCost / Math.max(1, horizon),
    upfrontCash: offer.downPayment + contributedTradeEquity, cashOutflow, contributedTradeEquity, netEconomicCost,
    presentValueCost, operatingCost, taxes, fees, totalInterestOrRent: interestThroughHorizon, incentives,
    remainingBalance, vehicleValue: endVehicleValue, equity, outTheDoor, amountFinanced, mileagePenalty: 0,
    dealerDiscount, dealerDiscountPercent: vehicle.msrp ? dealerDiscount / vehicle.msrp * 100 : 0,
    costPerMile: netEconomicCost / Math.max(1, assumptions.annualMileage * horizon / 12), quoteDifference,
    incompleteHorizon: false, warnings, score: 0, scoreComponents: [], schedule,
    breakdown: { depreciation, financing: interestThroughHorizon, taxes, fees, operating: operatingCost, mileageAndWear: 0 },
    math: [
      `Out-the-door = selling price + products − incentives + tax + fees = ${outTheDoor.toFixed(2)}`,
      `Amount financed = out-the-door − cash down − trade equity = ${amountFinanced.toFixed(2)}`,
      `Monthly payment uses the standard amortizing-loan formula = ${monthlyPayment.toFixed(2)}`,
      `Net economic cost = cash paid + contributed trade equity − ending equity = ${netEconomicCost.toFixed(2)}`,
    ],
  }
}
