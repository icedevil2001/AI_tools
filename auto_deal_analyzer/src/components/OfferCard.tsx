import { ArrowDown, ArrowUp, Copy, Star, Trash2 } from 'lucide-react'
import type { FinanceOffer, LeaseOffer, Offer, OfferAnalysis, Vehicle } from '../types'
import { money, percent } from '../format'
import { NumberField, SelectField, TextField, Toggle } from './Fields'

export default function OfferCard({ offer, vehicle, vehicles, analysis, full, onChange, onDuplicate, onDelete, onMove }: {
  offer: Offer; vehicle?: Vehicle; vehicles: Vehicle[]; analysis?: OfferAnalysis; full: boolean;
  onChange: (offer: Offer) => void; onDuplicate: () => void; onDelete: () => void; onMove: (direction: -1 | 1) => void
}) {
  const set = (key: string, value: unknown) => onChange({ ...offer, [key]: value } as Offer)
  return (
    <article className={`offer-card ${offer.selected ? 'is-selected' : ''}`}>
      <div className="offer-accent" />
      <header className="offer-header">
        <label className="selection-check"><input type="checkbox" checked={offer.selected} onChange={(event) => set('selected', event.target.checked)} /><span /></label>
        <span className={`type-badge ${offer.type}`}>{offer.type}</span>
        <div className="offer-heading-copy">
          <input className="offer-name" value={offer.name} aria-label="Offer name" onChange={(event) => set('name', event.target.value)} />
          <span>{vehicle ? `${vehicle.year} ${vehicle.make} ${vehicle.model} · ` : ''}{offer.dealer || 'Dealer not set'}</span>
        </div>
        <div className="offer-actions">
          <button className={`icon-button ${offer.favorite ? 'favorite' : ''}`} title="Mark favorite" aria-label="Mark favorite" onClick={() => set('favorite', !offer.favorite)}><Star size={16} fill={offer.favorite ? 'currentColor' : 'none'} /></button>
          <button className="icon-button" title="Move up" aria-label="Move up" onClick={() => onMove(-1)}><ArrowUp size={16} /></button>
          <button className="icon-button" title="Move down" aria-label="Move down" onClick={() => onMove(1)}><ArrowDown size={16} /></button>
          <button className="icon-button" title="Duplicate" aria-label="Duplicate offer" onClick={onDuplicate}><Copy size={16} /></button>
          <button className="icon-button danger" title="Delete" aria-label="Delete offer" onClick={onDelete}><Trash2 size={16} /></button>
        </div>
      </header>

      {analysis ? (
        <div className="offer-metrics">
          <div><span>Calculated payment</span><strong>{money(analysis.monthlyPayment)}</strong><small>/ month</small></div>
          <div className="primary-metric"><span>{analysis.incompleteHorizon ? 'Cost through lease end' : 'Net economic cost'}</span><strong>{money(analysis.netEconomicCost)}</strong><small>{analysis.incompleteHorizon ? 'not equal-horizon' : `through month ${analysis.schedule.length - 1}`}</small></div>
          <div><span>Deal score</span><strong>{Math.round(analysis.score)}</strong><small>/ 100</small></div>
        </div>
      ) : null}

      <div className="form-grid quick-grid">
        <SelectField label="Vehicle" value={offer.vehicleId} onChange={(value) => set('vehicleId', value)}>{vehicles.map((item) => <option key={item.id} value={item.id}>{item.year} {item.make} {item.model}</option>)}</SelectField>
        <TextField label="Dealer / lender" value={offer.dealer} onChange={(value) => set('dealer', value)} />
        <NumberField label="Selling price" value={offer.sellingPrice} onChange={(value) => set('sellingPrice', value)} prefix="$" />
        <NumberField label="Quoted payment" value={offer.quotedPayment} onChange={(value) => set('quotedPayment', value || undefined)} prefix="$" suffix="/mo" />
        {offer.type === 'finance' ? <FinanceQuick offer={offer} set={set} /> : <LeaseQuick offer={offer} set={set} />}
      </div>

      {full ? (
        <div className="full-deal-sheet">
          <div className="section-label"><span>Full deal sheet</span><span>Advanced fields</span></div>
          <div className="form-grid">
            <NumberField label="Destination" value={offer.destinationCharge} onChange={(value) => set('destinationCharge', value)} prefix="$" />
            <NumberField label="Dealer add-ons" value={offer.dealerAddOns} onChange={(value) => set('dealerAddOns', value)} prefix="$" />
            <NumberField label="Accessories" value={offer.accessories} onChange={(value) => set('accessories', value)} prefix="$" />
            <NumberField label="Manufacturer incentives" value={offer.manufacturerIncentives} onChange={(value) => set('manufacturerIncentives', value)} prefix="$" />
            <NumberField label="Government incentives" value={offer.governmentIncentives} onChange={(value) => set('governmentIncentives', value)} prefix="$" />
            <NumberField label="Loyalty incentive" value={offer.loyaltyIncentive} onChange={(value) => set('loyaltyIncentive', value)} prefix="$" />
            <NumberField label="Conquest incentive" value={offer.conquestIncentive} onChange={(value) => set('conquestIncentive', value)} prefix="$" />
            <NumberField label="Documentation fee" value={offer.docFee} onChange={(value) => set('docFee', value)} prefix="$" />
            <NumberField label="Registration" value={offer.registrationFee} onChange={(value) => set('registrationFee', value)} prefix="$" />
            <NumberField label="Title fee" value={offer.titleFee} onChange={(value) => set('titleFee', value)} prefix="$" />
            <NumberField label="Government fees" value={offer.governmentFees} onChange={(value) => set('governmentFees', value)} prefix="$" />
            <NumberField label="Other fees" value={offer.otherFees} onChange={(value) => set('otherFees', value)} prefix="$" />
            <NumberField label="Tax rate" value={offer.taxRate} onChange={(value) => set('taxRate', value)} suffix="%" step={0.01} />
            <NumberField label="Manual total tax" value={offer.manualTax} onChange={(value) => set('manualTax', value || undefined)} prefix="$" tip="When entered, this overrides the selected tax method." />
            {offer.type === 'finance' ? <FinanceFull offer={offer} set={set} /> : <LeaseFull offer={offer} set={set} />}
          </div>
        </div>
      ) : null}

      {analysis ? (
        <>
          {analysis.warnings.length ? <details className="offer-warnings"><summary>Review {analysis.warnings.length} item{analysis.warnings.length === 1 ? '' : 's'} in this offer</summary><div>{analysis.warnings.map((warning) => <p key={`${warning.title}-${warning.detail}`}><strong>{warning.title}</strong>{warning.detail}</p>)}</div></details> : null}
          <footer className="offer-footer">
            <div className={`quote-status ${analysis.quoteDifference !== undefined && Math.abs(analysis.quoteDifference) > Math.max(5, analysis.monthlyPayment * 0.01) ? 'mismatch' : 'match'}`}>
              <span>{analysis.quoteDifference === undefined ? 'Quote audit ready' : Math.abs(analysis.quoteDifference) <= Math.max(5, analysis.monthlyPayment * 0.01) ? '✓ Quote reconciles' : '⚠ Quote needs review'}</span>
              <small>{analysis.quoteDifference === undefined ? 'Enter the dealer payment to reverse-check it.' : `Difference: ${money(analysis.quoteDifference, 2)}/mo`}</small>
            </div>
            <div className="discount-stat"><span>Dealer discount</span><strong>{money(analysis.dealerDiscount)} · {percent(analysis.dealerDiscountPercent)}</strong><small>Manufacturer incentives excluded</small></div>
          </footer>
        </>
      ) : null}
    </article>
  )
}

function FinanceQuick({ offer, set }: { offer: FinanceOffer; set: (key: string, value: unknown) => void }) {
  return <>
    <NumberField label="Cash down" value={offer.downPayment} onChange={(value) => set('downPayment', value)} prefix="$" />
    <NumberField label="APR" value={offer.apr} onChange={(value) => set('apr', value)} suffix="%" step={0.01} />
    <SelectField label="Loan term" value={offer.termMonths} onChange={(value) => set('termMonths', Number(value))}>{[24, 36, 48, 60, 72, 84, 96].map((month) => <option value={month} key={month}>{month} months</option>)}</SelectField>
    <NumberField label="Trade value" value={offer.tradeValue} onChange={(value) => set('tradeValue', value)} prefix="$" />
    <NumberField label="Trade payoff" value={offer.tradePayoff} onChange={(value) => set('tradePayoff', value)} prefix="$" />
    <SelectField label="Tax method" value={offer.taxMethod} onChange={(value) => set('taxMethod', value)} tip="Tax rules vary. Choose the method that matches your quote."><option value="selling-price">Tax selling price</option><option value="minus-trade">Selling price minus trade</option><option value="after-rebates">After rebates</option><option value="custom">Custom / manual</option></SelectField>
  </>
}

function FinanceFull({ offer, set }: { offer: FinanceOffer; set: (key: string, value: unknown) => void }) {
  return <>
    <NumberField label="Pre-approved APR" value={offer.preapprovedApr} onChange={(value) => set('preapprovedApr', value || undefined)} suffix="%" step={0.01} />
    <NumberField label="Extended warranty" value={offer.warranty} onChange={(value) => set('warranty', value)} prefix="$" />
    <NumberField label="Service contract" value={offer.serviceContract} onChange={(value) => set('serviceContract', value)} prefix="$" />
    <NumberField label="GAP coverage" value={offer.gapCoverage} onChange={(value) => set('gapCoverage', value)} prefix="$" />
    <NumberField label="Dealer quoted OTD" value={offer.quotedOtd} onChange={(value) => set('quotedOtd', value || undefined)} prefix="$" />
    <NumberField label="Quoted amount financed" value={offer.quotedAmountFinanced} onChange={(value) => set('quotedAmountFinanced', value || undefined)} prefix="$" />
  </>
}

function LeaseQuick({ offer, set }: { offer: LeaseOffer; set: (key: string, value: unknown) => void }) {
  return <>
    <NumberField label="Cap reduction" value={offer.capCostReduction} onChange={(value) => set('capCostReduction', value)} prefix="$" />
    <SelectField label="Lease term" value={offer.termMonths} onChange={(value) => set('termMonths', Number(value))}>{[24, 27, 30, 33, 36, 39, 42, 48].map((month) => <option value={month} key={month}>{month} months</option>)}</SelectField>
    <NumberField label="Miles allowed" value={offer.annualMileageAllowance} onChange={(value) => set('annualMileageAllowance', value)} suffix="/yr" step={1000} />
    <NumberField label="Residual" value={offer.residualPercent} onChange={(value) => set('residualPercent', value)} suffix="% MSRP" step={0.1} />
    <NumberField label="Money factor" value={offer.moneyFactor} onChange={(value) => set('moneyFactor', value)} step={0.00001} tip={`Approximate APR equivalent: ${(offer.moneyFactor * 2400).toFixed(2)}%. This is a comparison convention, not a loan APR.`} />
    <SelectField label="Lease tax method" value={offer.taxMethod} onChange={(value) => set('taxMethod', value)}><option value="monthly-payment">Tax monthly payment</option><option value="total-payments-upfront">Tax payments upfront</option><option value="selling-price">Tax selling price</option><option value="custom">Custom / manual</option></SelectField>
  </>
}

function LeaseFull({ offer, set }: { offer: LeaseOffer; set: (key: string, value: unknown) => void }) {
  return <>
    <NumberField label="Residual value override" value={offer.residualValue} onChange={(value) => set('residualValue', value || undefined)} prefix="$" tip="Residual normally equals a percentage of MSRP, not negotiated price." />
    <NumberField label="Buy-rate money factor" value={offer.buyRateMoneyFactor} onChange={(value) => set('buyRateMoneyFactor', value || undefined)} step={0.00001} />
    <NumberField label="Acquisition fee" value={offer.acquisitionFee} onChange={(value) => set('acquisitionFee', value)} prefix="$" />
    <NumberField label="Security deposit" value={offer.securityDeposit} onChange={(value) => set('securityDeposit', value)} prefix="$" />
    <NumberField label="Disposition fee" value={offer.dispositionFee} onChange={(value) => set('dispositionFee', value)} prefix="$" />
    <NumberField label="Excess mileage" value={offer.excessMileageRate} onChange={(value) => set('excessMileageRate', value)} prefix="$" suffix="/mi" step={0.01} />
    <NumberField label="Expected wear" value={offer.expectedWear} onChange={(value) => set('expectedWear', value)} prefix="$" />
    <NumberField label="Other end charges" value={offer.otherEndCharges} onChange={(value) => set('otherEndCharges', value)} prefix="$" />
    <NumberField label="Other due at signing" value={offer.otherDueAtSigning} onChange={(value) => set('otherDueAtSigning', value)} prefix="$" />
    <NumberField label="Quoted adjusted cap" value={offer.quotedAdjustedCapCost} onChange={(value) => set('quotedAdjustedCapCost', value || undefined)} prefix="$" />
    <Toggle checked={offer.firstPaymentUpfront} onChange={(value) => set('firstPaymentUpfront', value)} label="First payment is due at signing" detail="Prevents the first payment from being counted again in month one" />
    <Toggle checked={offer.rollFeesIntoCap} onChange={(value) => set('rollFeesIntoCap', value)} label="Roll acquisition, doc and other fees into cap cost" detail="Otherwise these fees are treated as cash due at signing" />
  </>
}
