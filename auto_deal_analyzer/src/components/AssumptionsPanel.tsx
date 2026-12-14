import { ChevronDown, Gauge, Settings2 } from 'lucide-react'
import type { GlobalAssumptions, ScorePreset } from '../types'
import { NumberField, SelectField, Toggle } from './Fields'

export default function AssumptionsPanel({ value, onChange }: {
  value: GlobalAssumptions; onChange: (value: GlobalAssumptions) => void
}) {
  const set = <K extends keyof GlobalAssumptions>(key: K, next: GlobalAssumptions[K]) => onChange({ ...value, [key]: next })
  return (
    <section className="panel assumptions-panel" id="assumptions">
      <div className="panel-heading">
        <div className="icon-box"><Settings2 size={19} /></div>
        <div><p className="eyebrow">Model controls</p><h2>Comparison assumptions</h2></div>
        <div className="mode-switch" aria-label="Analysis mode">
          <button className={value.mode === 'basic' ? 'active' : ''} onClick={() => set('mode', 'basic')}>Basic</button>
          <button className={value.mode === 'advanced' ? 'active' : ''} onClick={() => set('mode', 'advanced')}>Advanced</button>
        </div>
      </div>
      <div className="assumption-grid">
        <SelectField label="Comparison horizon" value={value.horizonMonths} onChange={(next) => set('horizonMonths', Number(next))} tip="Every offer is measured at this same point in time.">
          {[24, 36, 48, 60, 72, 84, 120].map((months) => <option key={months} value={months}>{months / 12} years · {months} mo</option>)}
        </SelectField>
        <NumberField label="Expected mileage" value={value.annualMileage} onChange={(next) => set('annualMileage', next)} suffix="mi/yr" step={500} min={0} />
        <SelectField label="Lease horizon model" value={value.comparisonMode} onChange={(next) => set('comparisonMode', next as GlobalAssumptions['comparisonMode'])} tip="Continuous mode starts an equivalent replacement lease when one expires.">
          <option value="continuous">Continuous transportation</option><option value="simple">Stop at lease end</option>
        </SelectField>
        <SelectField label="Ranking priority" value={value.scorePreset} onChange={(next) => set('scorePreset', next as ScorePreset)}>
          <option value="total-cost">Lowest total cost</option><option value="monthly">Lowest monthly payment</option>
          <option value="three-year">Best 3-year deal</option><option value="long-term">Long-term ownership</option>
          <option value="upfront">Lowest upfront cash</option><option value="custom">Custom weights</option>
        </SelectField>
      </div>
      {value.scorePreset === 'custom' ? (
        <div className="custom-weights">
          <p className="eyebrow">Custom score weights</p>
          <div className="assumption-grid">
            {(Object.entries(value.customWeights) as Array<[keyof typeof value.customWeights, number]>).map(([key, weight]) => (
              <NumberField key={key} label={key.replace(/([A-Z])/g, ' $1')} value={weight} onChange={(next) => set('customWeights', { ...value.customWeights, [key]: next })} suffix="pts" min={0} />
            ))}
          </div>
        </div>
      ) : null}
      {value.mode === 'advanced' ? (
        <details className="advanced-box" open>
          <summary><span><Gauge size={16} /> Cost-of-ownership assumptions</span><ChevronDown size={16} /></summary>
          <div className="assumption-grid advanced-grid">
            <NumberField label="Investment return" value={value.investmentReturnRate} onChange={(next) => set('investmentReturnRate', next)} suffix="%" step={0.25} />
            <NumberField label="Inflation" value={value.inflationRate} onChange={(next) => set('inflationRate', next)} suffix="%" step={0.1} />
            <NumberField label="Gas price" value={value.fuelPrice} onChange={(next) => set('fuelPrice', next)} prefix="$" step={0.05} />
            <NumberField label="Electricity" value={value.electricityPrice} onChange={(next) => set('electricityPrice', next)} prefix="$" suffix="/kWh" step={0.01} />
            <NumberField label="Insurance" value={value.insuranceAnnual} onChange={(next) => set('insuranceAnnual', next)} prefix="$" suffix="/yr" step={50} />
            <NumberField label="Maintenance" value={value.maintenanceAnnual} onChange={(next) => set('maintenanceAnnual', next)} prefix="$" suffix="/yr" step={50} />
            <NumberField label="Expected repairs" value={value.repairsAnnual} onChange={(next) => set('repairsAnnual', next)} prefix="$" suffix="/yr" step={50} />
            <NumberField label="Tires" value={value.tiresAnnual} onChange={(next) => set('tiresAnnual', next)} prefix="$" suffix="/yr" step={25} />
            <NumberField label="Registration" value={value.registrationAnnual} onChange={(next) => set('registrationAnnual', next)} prefix="$" suffix="/yr" step={25} />
          </div>
          <div className="toggle-grid">
            <Toggle checked={value.includeOperatingCosts} onChange={(next) => set('includeOperatingCosts', next)} label="Include operating costs" detail="Energy, insurance, maintenance, repairs, tires and registration" />
            <Toggle checked={value.includeTimeValue} onChange={(next) => set('includeTimeValue', next)} label="Use time value of money" detail="Discount future cash flows using the investment-return assumption" />
          </div>
        </details>
      ) : null}
      <p className="tax-note">Tax treatment varies by jurisdiction. Verify state and local rules before making a purchase decision.</p>
    </section>
  )
}
