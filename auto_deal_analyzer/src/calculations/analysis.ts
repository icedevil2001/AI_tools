import type { GlobalAssumptions, Offer, OfferAnalysis, ScorePreset, ScoreWeights, Vehicle } from '../types'
import { analyzeFinance } from './finance'
import { analyzeLease } from './lease'

const PRESETS: Record<Exclude<ScorePreset, 'custom'>, ScoreWeights> = {
  'total-cost': { totalCost: 40, monthly: 10, upfront: 8, price: 14, financing: 10, fees: 8, equity: 10 },
  monthly: { totalCost: 15, monthly: 45, upfront: 15, price: 8, financing: 7, fees: 5, equity: 5 },
  'three-year': { totalCost: 38, monthly: 15, upfront: 10, price: 12, financing: 10, fees: 8, equity: 7 },
  'long-term': { totalCost: 38, monthly: 7, upfront: 5, price: 15, financing: 10, fees: 8, equity: 17 },
  upfront: { totalCost: 15, monthly: 15, upfront: 45, price: 8, financing: 7, fees: 5, equity: 5 },
}

const labels: Record<keyof ScoreWeights, string> = {
  totalCost: 'Total cost', monthly: 'Monthly affordability', upfront: 'Upfront cash', price: 'Selling price',
  financing: 'Rate quality', fees: 'Fee quality', equity: 'Equity outcome',
}

const lowerIsBetter = (value: number, min: number, max: number) => max === min ? 100 : 100 * (max - value) / (max - min)
const higherIsBetter = (value: number, min: number, max: number) => max === min ? 100 : 100 * (value - min) / (max - min)

export function analyzeOffers(offers: Offer[], vehicles: Vehicle[], assumptions: GlobalAssumptions): OfferAnalysis[] {
  const vehicleMap = new Map(vehicles.map((vehicle) => [vehicle.id, vehicle]))
  const base = offers.flatMap((offer) => {
    const vehicle = vehicleMap.get(offer.vehicleId)
    if (!vehicle) return []
    return [offer.type === 'finance' ? analyzeFinance(offer, vehicle, assumptions) : analyzeLease(offer, vehicle, assumptions)]
  })
  if (base.length === 0) return []
  const comparable = base.filter((item) => !item.incompleteHorizon)
  const pool = comparable.length ? comparable : base
  const metric = (key: 'netEconomicCost' | 'monthlyPayment' | 'upfrontCash' | 'dealerDiscountPercent' | 'fees' | 'equity') => pool.map((a) => a[key])
  const ranges = Object.fromEntries(['netEconomicCost', 'monthlyPayment', 'upfrontCash', 'dealerDiscountPercent', 'fees', 'equity'].map((key) => {
    const values = metric(key as Parameters<typeof metric>[0])
    return [key, { min: Math.min(...values), max: Math.max(...values) }]
  })) as Record<string, { min: number; max: number }>
  const weights = assumptions.scorePreset === 'custom' ? assumptions.customWeights : PRESETS[assumptions.scorePreset]
  return base.map((analysis) => {
    const offer = offers.find((candidate) => candidate.id === analysis.offerId)!
    const rateMarkup = offer.type === 'finance'
      ? Math.max(0, offer.apr - (offer.preapprovedApr ?? offer.apr))
      : Math.max(0, offer.moneyFactor - (offer.buyRateMoneyFactor ?? offer.moneyFactor)) * 2400
    const raw: Record<keyof ScoreWeights, number> = {
      totalCost: lowerIsBetter(analysis.netEconomicCost, ranges.netEconomicCost.min, ranges.netEconomicCost.max),
      monthly: lowerIsBetter(analysis.monthlyPayment, ranges.monthlyPayment.min, ranges.monthlyPayment.max),
      upfront: lowerIsBetter(analysis.upfrontCash, ranges.upfrontCash.min, ranges.upfrontCash.max),
      price: higherIsBetter(analysis.dealerDiscountPercent, ranges.dealerDiscountPercent.min, ranges.dealerDiscountPercent.max),
      financing: Math.max(0, 100 - rateMarkup * 20),
      fees: lowerIsBetter(analysis.fees, ranges.fees.min, ranges.fees.max),
      equity: higherIsBetter(analysis.equity, ranges.equity.min, ranges.equity.max),
    }
    const weightTotal = Math.max(1, Object.values(weights).reduce((sum, value) => sum + value, 0))
    const scoreComponents = (Object.keys(weights) as Array<keyof ScoreWeights>).map((key) => ({ key, label: labels[key], score: raw[key], weight: weights[key] }))
    const score = scoreComponents.reduce((sum, component) => sum + component.score * component.weight, 0) / weightTotal
    return { ...analysis, score: analysis.incompleteHorizon ? score * 0.65 : score, scoreComponents }
  })
}

