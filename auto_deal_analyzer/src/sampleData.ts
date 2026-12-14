import type { AppData, FinanceOffer, LeaseOffer, Vehicle } from './types'

export const defaultAssumptions: AppData['assumptions'] = {
  horizonMonths: 60,
  annualMileage: 12_000,
  investmentReturnRate: 5,
  inflationRate: 2.5,
  fuelPrice: 4.35,
  electricityPrice: 0.19,
  insuranceAnnual: 1_920,
  maintenanceAnnual: 650,
  repairsAnnual: 300,
  tiresAnnual: 220,
  registrationAnnual: 360,
  includeOperatingCosts: false,
  includeTimeValue: false,
  mode: 'basic',
  comparisonMode: 'continuous',
  scorePreset: 'total-cost',
  customWeights: { totalCost: 35, monthly: 15, upfront: 10, price: 15, financing: 10, fees: 10, equity: 5 },
}

const vehicles: Vehicle[] = [
  {
    id: 'veh-ioniq', year: 2026, make: 'Hyundai', model: 'IONIQ 5', trim: 'SEL AWD', condition: 'new',
    msrp: 51_125, marketValue: 48_500, currentMileage: 12, fuelType: 'electric', mpg: 0,
    kwhPer100Miles: 31, annualDepreciationRate: 16, notes: 'SAMPLE DATA',
  },
  {
    id: 'veh-rav4', year: 2026, make: 'Toyota', model: 'RAV4 Hybrid', trim: 'XLE Premium', condition: 'new',
    msrp: 39_870, marketValue: 39_100, currentMileage: 8, fuelType: 'hybrid', mpg: 39,
    kwhPer100Miles: 0, annualDepreciationRate: 11.5, notes: 'SAMPLE DATA',
  },
]

const shared = {
  selected: true, favorite: false, destinationCharge: 0, accessories: 0, loyaltyIncentive: 0,
  conquestIncentive: 0, titleFee: 85, governmentFees: 42, otherFees: 0, taxRate: 8.25,
}

const offers: Array<FinanceOffer | LeaseOffer> = [
  {
    ...shared, id: 'offer-ioniq-lease', vehicleId: 'veh-ioniq', type: 'lease', name: 'IONIQ lease special',
    dealer: 'Harbor Hyundai', sellingPrice: 47_300, dealerAddOns: 0, manufacturerIncentives: 7_500,
    governmentIncentives: 0, docFee: 85, registrationFee: 620, taxMethod: 'monthly-payment', termMonths: 36,
    annualMileageAllowance: 10_000, excessMileageRate: 0.25, residualPercent: 53, moneyFactor: 0.00158,
    buyRateMoneyFactor: 0.00138, capCostReduction: 2_999, acquisitionFee: 650, securityDeposit: 0,
    dispositionFee: 400, expectedWear: 300, otherEndCharges: 0, firstPaymentUpfront: true,
    rollFeesIntoCap: false, otherDueAtSigning: 0, quotedPayment: 429, notes: 'SAMPLE DATA',
  },
  {
    ...shared, id: 'offer-ioniq-finance', vehicleId: 'veh-ioniq', type: 'finance', name: 'IONIQ promo finance',
    dealer: 'Harbor Hyundai', sellingPrice: 47_300, dealerAddOns: 895, manufacturerIncentives: 2_500,
    governmentIncentives: 0, docFee: 85, registrationFee: 620, taxMethod: 'after-rebates', downPayment: 5_000,
    tradeValue: 0, tradePayoff: 0, apr: 2.99, preapprovedApr: 5.4, termMonths: 60, warranty: 0,
    serviceContract: 0, gapCoverage: 0, quotedPayment: 785, notes: 'SAMPLE DATA',
  },
  {
    ...shared, id: 'offer-rav4-finance', vehicleId: 'veh-rav4', type: 'finance', name: 'Credit union financing',
    dealer: 'Canyon Toyota + Local CU', sellingPrice: 38_650, dealerAddOns: 0, manufacturerIncentives: 500,
    governmentIncentives: 0, docFee: 150, registrationFee: 540, taxMethod: 'minus-trade', downPayment: 3_000,
    tradeValue: 9_500, tradePayoff: 6_200, apr: 5.15, preapprovedApr: 5.15, termMonths: 72, warranty: 0,
    serviceContract: 0, gapCoverage: 0, quotedPayment: 568, favorite: true, notes: 'SAMPLE DATA',
  },
  {
    ...shared, id: 'offer-rav4-lease', vehicleId: 'veh-rav4', type: 'lease', name: 'RAV4 low-drive-off lease',
    dealer: 'Valley Toyota', sellingPrice: 39_250, dealerAddOns: 499, manufacturerIncentives: 1_000,
    governmentIncentives: 0, docFee: 650, registrationFee: 540, taxMethod: 'monthly-payment', termMonths: 36,
    annualMileageAllowance: 12_000, excessMileageRate: 0.20, residualPercent: 64, moneyFactor: 0.00245,
    buyRateMoneyFactor: 0.00225, capCostReduction: 0, acquisitionFee: 795, securityDeposit: 0,
    dispositionFee: 350, expectedWear: 150, otherEndCharges: 0, firstPaymentUpfront: true,
    rollFeesIntoCap: false, otherDueAtSigning: 0, quotedPayment: 545, notes: 'SAMPLE DATA',
  },
]

export const sampleData: AppData = {
  schemaVersion: 1,
  assumptions: defaultAssumptions,
  vehicles,
  offers,
  ui: { inputMode: 'quick', offerFilter: 'all' },
}

export function freshSampleData(): AppData {
  return structuredClone(sampleData)
}

