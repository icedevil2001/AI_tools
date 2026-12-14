import type { ReactNode } from 'react'
import { Info } from 'lucide-react'

export function NumberField({ label, value, onChange, prefix, suffix, step = 1, min, tip }: {
  label: string; value: number | undefined; onChange: (value: number) => void; prefix?: string; suffix?: string;
  step?: number; min?: number; tip?: string
}) {
  return (
    <label className="field">
      <span className="field-label">{label}{tip ? <span className="tooltip" data-tip={tip}><Info size={12} /></span> : null}</span>
      <span className="input-shell">
        {prefix ? <span>{prefix}</span> : null}
        <input type="number" value={value ?? ''} min={min} step={step} onChange={(event) => onChange(Number(event.target.value) || 0)} />
        {suffix ? <span>{suffix}</span> : null}
      </span>
    </label>
  )
}

export function TextField({ label, value, onChange, placeholder }: {
  label: string; value: string; onChange: (value: string) => void; placeholder?: string
}) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <span className="input-shell"><input value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} /></span>
    </label>
  )
}

export function SelectField({ label, value, onChange, children, tip }: {
  label: string; value: string | number; onChange: (value: string) => void; children: ReactNode; tip?: string
}) {
  return (
    <label className="field">
      <span className="field-label">{label}{tip ? <span className="tooltip" data-tip={tip}><Info size={12} /></span> : null}</span>
      <span className="input-shell"><select value={value} onChange={(event) => onChange(event.target.value)}>{children}</select></span>
    </label>
  )
}

export function Toggle({ checked, onChange, label, detail }: {
  checked: boolean; onChange: (checked: boolean) => void; label: string; detail?: string
}) {
  return (
    <label className="toggle-row">
      <button type="button" className={`toggle ${checked ? 'is-on' : ''}`} role="switch" aria-checked={checked} onClick={() => onChange(!checked)}>
        <span />
      </button>
      <span><strong>{label}</strong>{detail ? <small>{detail}</small> : null}</span>
    </label>
  )
}

