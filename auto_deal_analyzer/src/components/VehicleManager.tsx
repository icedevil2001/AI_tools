import { CarFront, ChevronDown, Plus, Trash2 } from 'lucide-react'
import type { Vehicle } from '../types'
import { NumberField, SelectField, TextField } from './Fields'

export default function VehicleManager({ vehicles, onChange, onAdd, onDelete }: {
  vehicles: Vehicle[]; onChange: (vehicle: Vehicle) => void; onAdd: () => void; onDelete: (id: string) => void
}) {
  return (
    <details className="panel vehicle-manager" open>
      <summary className="panel-heading">
        <div className="icon-box"><CarFront size={19} /></div>
        <div><p className="eyebrow">Your garage · edit vehicle details here</p><h2>{vehicles.length} vehicles</h2></div>
        <span className="summary-actions"><span className="button ghost small" onClick={(event) => { event.preventDefault(); onAdd() }}><Plus size={14} /> Add vehicle only</span><ChevronDown size={18} /></span>
      </summary>
      <div className="vehicle-list">
        {vehicles.map((vehicle) => {
          const set = <K extends keyof Vehicle>(key: K, value: Vehicle[K]) => onChange({ ...vehicle, [key]: value })
          return (
            <div className="vehicle-row" key={vehicle.id}>
              <div className="vehicle-row-title"><strong>{vehicle.year} {vehicle.make} {vehicle.model}</strong><span>{vehicle.trim}</span></div>
              <div className="form-grid vehicle-grid">
                <NumberField label="Year" value={vehicle.year} onChange={(v) => set('year', v)} />
                <TextField label="Make" value={vehicle.make} onChange={(v) => set('make', v)} />
                <TextField label="Model" value={vehicle.model} onChange={(v) => set('model', v)} />
                <TextField label="Trim" value={vehicle.trim} onChange={(v) => set('trim', v)} />
                <SelectField label="Condition" value={vehicle.condition} onChange={(v) => set('condition', v as Vehicle['condition'])}><option value="new">New</option><option value="used">Used</option><option value="cpo">CPO</option></SelectField>
                <NumberField label="MSRP" value={vehicle.msrp} onChange={(v) => set('msrp', v)} prefix="$" />
                <NumberField label="Market value" value={vehicle.marketValue} onChange={(v) => set('marketValue', v)} prefix="$" />
                <SelectField label="Fuel type" value={vehicle.fuelType} onChange={(v) => set('fuelType', v as Vehicle['fuelType'])}><option value="gas">Gas</option><option value="hybrid">Hybrid</option><option value="plug-in-hybrid">Plug-in hybrid</option><option value="electric">Electric</option></SelectField>
                {vehicle.fuelType === 'electric' ? <NumberField label="Efficiency" value={vehicle.kwhPer100Miles} onChange={(v) => set('kwhPer100Miles', v)} suffix="kWh/100mi" /> : <NumberField label="Efficiency" value={vehicle.mpg} onChange={(v) => set('mpg', v)} suffix="MPG" />}
                <NumberField label="Annual depreciation" value={vehicle.annualDepreciationRate} onChange={(v) => set('annualDepreciationRate', v)} suffix="%" step={0.5} />
                <NumberField label="Mileage override" value={vehicle.expectedAnnualMileage} onChange={(v) => set('expectedAnnualMileage', v || undefined)} suffix="mi/yr" />
                <NumberField label="Horizon resale override" value={vehicle.resaleValueOverride} onChange={(v) => set('resaleValueOverride', v || undefined)} prefix="$" tip="Optional value at the selected comparison horizon." />
              </div>
              <button className="icon-button danger" aria-label="Delete vehicle" title="Delete vehicle" disabled={vehicles.length === 1} onClick={() => onDelete(vehicle.id)}><Trash2 size={16} /></button>
            </div>
          )
        })}
      </div>
    </details>
  )
}
