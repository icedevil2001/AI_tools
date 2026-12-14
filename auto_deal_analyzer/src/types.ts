export type OfferType = 'finance' | 'lease'
export type InputMode = 'quick' | 'full'
export type AppMode = 'basic' | 'advanced'
export type ComparisonMode = 'simple' | 'continuous'
export type ScorePreset = 'total-cost' | 'monthly' | 'three-year' | 'long-term' | 'upfront' | 'custom'
export type FuelType = 'gas' | 'hybrid' | 'plug-in-hybrid' | 'electric'
export type FinanceTaxMethod = 'selling-price' | 'minus-trade' | 'after-rebates' | 'custom'
export type LeaseTaxMethod = 'monthly-payment' | 'total-payments-upfront' | 'selling-price' | 'custom'

export interface GlobalAssumptions {
  horizonMonths: number
  annualMileage: number
  investmentReturnRate: number
  inflationRate: number
  fuelPrice: number
  electricityPrice: number
  insuranceAnnual: number
  maintenanceAnnual: number
  repairsAnnual: number
  tiresAnnual: number
  registrationAnnual: number
  includeOperatingCosts: boolean
  includeTimeValue: boolean
  mode: AppMode
  comparisonMode: ComparisonMode
  scorePreset: ScorePreset
  customWeights: ScoreWeights
}

export interface ScoreWeights {
  totalCost: number
  monthly: number
  upfront: number
  price: number
  financing: number
  fees: number
  equity: number
}

export interface Vehicle {
  id: string
  year: number
  make: string
  model: string
  trim: string
  condition: 'new' | 'used' | 'cpo'
  msrp: number
  marketValue: number
  currentMileage: number
  expectedAnnualMileage?: number
  fuelType: FuelType
  mpg: number
  kwhPer100Miles: number
  annualDepreciationRate: number
  resaleValueOverride?: number
  vin?: string
  stockNumber?: string
  url?: string
  notes?: string
}

export interface BaseOffer {
  id: string
  vehicleId: string
  type: OfferType
  name: string
  dealer: string
  selected: boolean
  favorite: boolean
  sellingPrice: number
  destinationCharge: number
  dealerAddOns: number
  accessories: number
  manufacturerIncentives: number
  governmentIncentives: number
  loyaltyIncentive: number
  conquestIncentive: number
  docFee: number
  registrationFee: number
  titleFee: number
  governmentFees: number
  otherFees: number
  taxRate: number
  manualTax?: number
  quotedPayment?: number
  notes?: string
}

export interface FinanceOffer extends BaseOffer {
  type: 'finance'
  taxMethod: FinanceTaxMethod
  downPayment: number
  tradeValue: number
  tradePayoff: number
  apr: number
  preapprovedApr?: number
  termMonths: number
  warranty: number
  serviceContract: number
  gapCoverage: number
  quotedOtd?: number
  quotedAmountFinanced?: number
}

export interface LeaseOffer extends BaseOffer {
  type: 'lease'
  taxMethod: LeaseTaxMethod
  termMonths: number
  annualMileageAllowance: number
  excessMileageRate: number
  residualPercent: number
  residualValue?: number
  moneyFactor: number
  buyRateMoneyFactor?: number
  capCostReduction: number
  acquisitionFee: number
  securityDeposit: number
  dispositionFee: number
  expectedWear: number
  otherEndCharges: number
  firstPaymentUpfront: boolean
  rollFeesIntoCap: boolean
  otherDueAtSigning: number
  quotedAdjustedCapCost?: number
}

export type Offer = FinanceOffer | LeaseOffer

export interface Warning {
  severity: 'review' | 'caution'
  title: string
  detail: string
}

export interface ScoreComponent {
  key: keyof ScoreWeights
  label: string
  score: number
  weight: number
}

export interface MonthlyPoint {
  month: number
  cashFlow: number
  cumulativeCash: number
  remainingBalance: number
  vehicleValue: number
  netCost: number
}

export interface CostBreakdown {
  depreciation: number
  financing: number
  taxes: number
  fees: number
  operating: number
  mileageAndWear: number
}

export interface OfferAnalysis {
  offerId: string
  type: OfferType
  monthlyPayment: number
  effectiveMonthlyCost: number
  upfrontCash: number
  cashOutflow: number
  contributedTradeEquity: number
  netEconomicCost: number
  presentValueCost: number
  operatingCost: number
  taxes: number
  fees: number
  totalInterestOrRent: number
  incentives: number
  remainingBalance: number
  vehicleValue: number
  equity: number
  outTheDoor?: number
  amountFinanced?: number
  adjustedCapCost?: number
  residualValue?: number
  mileagePenalty: number
  dealerDiscount: number
  dealerDiscountPercent: number
  costPerMile: number
  quoteDifference?: number
  incompleteHorizon: boolean
  warnings: Warning[]
  score: number
  scoreComponents: ScoreComponent[]
  schedule: MonthlyPoint[]
  breakdown: CostBreakdown
  math: string[]
}

export interface UiPreferences {
  inputMode: InputMode
  offerFilter: 'all' | OfferType
}

export interface AppData {
  schemaVersion: 1
  assumptions: GlobalAssumptions
  vehicles: Vehicle[]
  offers: Offer[]
  ui: UiPreferences
}

