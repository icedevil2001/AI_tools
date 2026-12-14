import { CarFront, Check, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import type { FuelType, OfferType } from '../types'
import { NumberField, SelectField, TextField } from './Fields'

export interface NewDealInput {
  type: OfferType
  year: number
  make: string
  model: string
  trim: string
  msrp: number
  marketValue: number
  fuelType: FuelType
  efficiency: number
  expectedMonthlyMileage: number
  offerName: string
  dealer: string
  sellingPrice: number
  quotedPayment: number
  downPayment: number
  otherDueAtSigning: number
  apr: number
  termMonths: number
  annualMileageAllowance: number
  residualPercent: number
  moneyFactor: number
  taxRate: number
  docFee: number
}

const initialDraft = (): NewDealInput => ({
  type: 'finance', year: new Date().getFullYear(), make: '', model: '', trim: '', msrp: 40_000,
  marketValue: 40_000, fuelType: 'gas', efficiency: 30, expectedMonthlyMileage: 1_000,
  offerName: '', dealer: '', sellingPrice: 40_000, quotedPayment: 0, downPayment: 3_000,
  otherDueAtSigning: 0, apr: 5.9, termMonths: 60, annualMileageAllowance: 12_000,
  residualPercent: 58, moneyFactor: 0.0021, taxRate: 8.25, docFee: 150,
})

export default function AddDealModal({ open, onClose, onSubmit }: {
  open: boolean; onClose: () => void; onSubmit: (deal: NewDealInput) => void
}) {
  const [draft, setDraft] = useState(initialDraft)
  useEffect(() => {
    if (!open) return
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previous }
  }, [open])
  if (!open) return null
  const set = <K extends keyof NewDealInput>(key: K, value: NewDealInput[K]) => setDraft((current) => ({ ...current, [key]: value }))
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!draft.make.trim() || !draft.model.trim()) return
    onSubmit(draft)
    setDraft(initialDraft())
  }
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section className="deal-modal" role="dialog" aria-modal="true" aria-labelledby="add-deal-title">
        <header className="modal-header">
          <span className="modal-icon"><CarFront size={21} /></span>
          <div><p className="eyebrow">Manual entry</p><h2 id="add-deal-title">Add a vehicle + offer</h2><p>Capture the car and the dealer terms together. You can refine every field later.</p></div>
          <button type="button" className="icon-button" aria-label="Close entry form" onClick={onClose}><X size={17} /></button>
        </header>
        <form onSubmit={submit}>
          <div className="deal-type-picker" aria-label="Offer type">
            <button type="button" className={draft.type === 'finance' ? 'active' : ''} onClick={() => set('type', 'finance')}><span>Finance</span><small>Buy and build equity</small></button>
            <button type="button" className={draft.type === 'lease' ? 'active' : ''} onClick={() => set('type', 'lease')}><span>Lease</span><small>Use and return</small></button>
          </div>

          <div className="modal-section">
            <div className="modal-section-title"><span>1</span><div><strong>Vehicle details</strong><small>The exact car you want to compare</small></div></div>
            <div className="modal-form-grid vehicle-entry-grid">
              <NumberField label="Year" value={draft.year} onChange={(value) => set('year', value)} />
              <TextField label="Make *" value={draft.make} onChange={(value) => set('make', value)} placeholder="Toyota" />
              <TextField label="Model *" value={draft.model} onChange={(value) => set('model', value)} placeholder="RAV4 Hybrid" />
              <TextField label="Trim" value={draft.trim} onChange={(value) => set('trim', value)} placeholder="XLE Premium" />
              <NumberField label="MSRP / sticker price" value={draft.msrp} onChange={(value) => set('msrp', value)} prefix="$" />
              <NumberField label="Market value estimate" value={draft.marketValue} onChange={(value) => set('marketValue', value)} prefix="$" />
              <SelectField label="Fuel type" value={draft.fuelType} onChange={(value) => set('fuelType', value as FuelType)}><option value="gas">Gas</option><option value="hybrid">Hybrid</option><option value="plug-in-hybrid">Plug-in hybrid</option><option value="electric">Electric</option></SelectField>
              <NumberField label={draft.fuelType === 'electric' ? 'Efficiency' : 'Fuel economy'} value={draft.efficiency} onChange={(value) => set('efficiency', value)} suffix={draft.fuelType === 'electric' ? 'kWh/100mi' : 'MPG'} />
              <NumberField label="Expected driving" value={draft.expectedMonthlyMileage} onChange={(value) => set('expectedMonthlyMileage', value)} suffix="mi/month" step={100} tip="Converted to annual mileage for cost and lease-overage calculations." />
            </div>
          </div>

          <div className="modal-section">
            <div className="modal-section-title"><span>2</span><div><strong>Dealer offer</strong><small>Enter the numbers from the quote or advertisement</small></div></div>
            <div className="modal-form-grid offer-entry-grid">
              <TextField label="Offer name" value={draft.offerName} onChange={(value) => set('offerName', value)} placeholder={`${draft.make || 'Vehicle'} ${draft.type} offer`} />
              <TextField label="Dealer / lender" value={draft.dealer} onChange={(value) => set('dealer', value)} placeholder="Dealer or credit union" />
              <NumberField label="Negotiated price" value={draft.sellingPrice} onChange={(value) => set('sellingPrice', value)} prefix="$" />
              <NumberField label="Quoted monthly payment" value={draft.quotedPayment} onChange={(value) => set('quotedPayment', value)} prefix="$" suffix="/mo" />
              <NumberField label={draft.type === 'finance' ? 'Down payment' : 'Lease down payment'} value={draft.downPayment} onChange={(value) => set('downPayment', value)} prefix="$" />
              {draft.type === 'finance' ? (
                <>
                  <NumberField label="APR" value={draft.apr} onChange={(value) => set('apr', value)} suffix="%" step={0.01} />
                  <SelectField label="Loan term" value={draft.termMonths} onChange={(value) => set('termMonths', Number(value))}>{[24, 36, 48, 60, 72, 84, 96].map((months) => <option key={months} value={months}>{months} months</option>)}</SelectField>
                </>
              ) : (
                <>
                  <SelectField label="Lease term" value={draft.termMonths} onChange={(value) => set('termMonths', Number(value))}>{[24, 27, 30, 33, 36, 39, 42, 48].map((months) => <option key={months} value={months}>{months} months</option>)}</SelectField>
                  <NumberField label="Mileage allowance" value={draft.annualMileageAllowance} onChange={(value) => set('annualMileageAllowance', value)} suffix="mi/year" step={1_000} />
                  <NumberField label="Residual" value={draft.residualPercent} onChange={(value) => set('residualPercent', value)} suffix="% MSRP" step={0.1} />
                  <NumberField label="Money factor" value={draft.moneyFactor} onChange={(value) => set('moneyFactor', value)} step={0.00001} />
                  <NumberField label="Other due at signing" value={draft.otherDueAtSigning} onChange={(value) => set('otherDueAtSigning', value)} prefix="$" />
                </>
              )}
              <NumberField label="Sales tax" value={draft.taxRate} onChange={(value) => set('taxRate', value)} suffix="%" step={0.01} />
              <NumberField label="Documentation fee" value={draft.docFee} onChange={(value) => set('docFee', value)} prefix="$" />
            </div>
          </div>

          <footer className="modal-footer">
            <p><Check size={14} /> This entry will be selected and compared immediately.</p>
            <div><button type="button" className="button ghost modal-cancel" onClick={onClose}>Cancel</button><button type="submit" className="button primary" disabled={!draft.make.trim() || !draft.model.trim()}>Add to comparison</button></div>
          </footer>
        </form>
      </section>
    </div>
  )
}
