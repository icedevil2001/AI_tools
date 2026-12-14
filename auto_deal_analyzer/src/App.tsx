import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownToLine, Car, ChevronRight, FileJson, Menu, Plus, RotateCcw, ShieldCheck, Sparkles, X } from 'lucide-react'
import AssumptionsPanel from './components/AssumptionsPanel'
import AddDealModal from './components/AddDealModal'
import type { NewDealInput } from './components/AddDealModal'
import OfferCard from './components/OfferCard'
import Results from './components/Results'
import VehicleManager from './components/VehicleManager'
import { analyzeOffers } from './calculations/analysis'
import { freshSampleData } from './sampleData'
import { clearData, loadData, parseImportedData, saveData } from './storage'
import type { AppData, FinanceOffer, LeaseOffer, Offer, OfferType, Vehicle } from './types'

const Charts = lazy(() => import('./components/Charts'))

const id = (prefix: string) => `${prefix}-${crypto.randomUUID()}`

function newBase(vehicleId: string, type: OfferType) {
  return {
    id: id('offer'), vehicleId, type, name: type === 'finance' ? 'New finance offer' : 'New lease offer', dealer: '',
    selected: true, favorite: false, sellingPrice: 40_000, destinationCharge: 0, dealerAddOns: 0, accessories: 0,
    manufacturerIncentives: 0, governmentIncentives: 0, loyaltyIncentive: 0, conquestIncentive: 0,
    docFee: 150, registrationFee: 500, titleFee: 75, governmentFees: 0, otherFees: 0, taxRate: 8.25,
  }
}

function newOffer(vehicleId: string, type: OfferType): Offer {
  const base = newBase(vehicleId, type)
  if (type === 'finance') return {
    ...base, type, taxMethod: 'selling-price', downPayment: 3_000, tradeValue: 0, tradePayoff: 0, apr: 5.9,
    termMonths: 60, warranty: 0, serviceContract: 0, gapCoverage: 0,
  } satisfies FinanceOffer
  return {
    ...base, type, taxMethod: 'monthly-payment', termMonths: 36, annualMileageAllowance: 12_000,
    excessMileageRate: 0.25, residualPercent: 58, moneyFactor: 0.0021, capCostReduction: 0,
    acquisitionFee: 695, securityDeposit: 0, dispositionFee: 395, expectedWear: 0, otherEndCharges: 0,
    firstPaymentUpfront: true, rollFeesIntoCap: false, otherDueAtSigning: 0,
  } satisfies LeaseOffer
}

function newVehicle(): Vehicle {
  return {
    id: id('vehicle'), year: 2026, make: 'Make', model: 'Model', trim: 'Trim', condition: 'new', msrp: 40_000,
    marketValue: 39_000, currentMileage: 0, fuelType: 'gas', mpg: 30, kwhPer100Miles: 0,
    annualDepreciationRate: 14,
  }
}

export default function App() {
  const [data, setData] = useState<AppData>(() => loadData())
  const [toast, setToast] = useState('')
  const [mobileNav, setMobileNav] = useState(false)
  const [addDealOpen, setAddDealOpen] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => saveData(data), [data])
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 2600)
    return () => window.clearTimeout(timer)
  }, [toast])

  const selectedOffers = useMemo(() => data.offers.filter((offer) => offer.selected), [data.offers])
  const analyses = useMemo(() => analyzeOffers(selectedOffers, data.vehicles, data.assumptions), [selectedOffers, data.vehicles, data.assumptions])
  const analysisMap = useMemo(() => new Map(analyses.map((analysis) => [analysis.offerId, analysis])), [analyses])
  const visibleOffers = useMemo(() => data.offers.filter((offer) => data.ui.offerFilter === 'all' || offer.type === data.ui.offerFilter), [data.offers, data.ui.offerFilter])

  const updateOffer = (updated: Offer) => setData((current) => ({ ...current, offers: current.offers.map((offer) => offer.id === updated.id ? updated : offer) }))
  const addOffer = (type: OfferType) => {
    const vehicleId = data.vehicles[0]?.id
    if (!vehicleId) return
    setData((current) => ({ ...current, offers: [...current.offers, newOffer(vehicleId, type)] }))
    requestAnimationFrame(() => document.getElementById('offers')?.scrollIntoView({ behavior: 'smooth' }))
  }
  const addVehicleDeal = (entry: NewDealInput) => {
    const vehicle: Vehicle = {
      ...newVehicle(),
      id: id('vehicle'),
      year: entry.year,
      make: entry.make.trim(),
      model: entry.model.trim(),
      trim: entry.trim.trim(),
      msrp: entry.msrp,
      marketValue: entry.marketValue,
      fuelType: entry.fuelType,
      mpg: entry.fuelType === 'electric' ? 0 : entry.efficiency,
      kwhPer100Miles: entry.fuelType === 'electric' ? entry.efficiency : 0,
      expectedAnnualMileage: entry.expectedMonthlyMileage * 12,
    }
    const baseOffer = newOffer(vehicle.id, entry.type)
    const offer = {
      ...baseOffer,
      name: entry.offerName.trim() || `${entry.make.trim()} ${entry.model.trim()} ${entry.type}`,
      dealer: entry.dealer.trim(),
      sellingPrice: entry.sellingPrice,
      quotedPayment: entry.quotedPayment || undefined,
      taxRate: entry.taxRate,
      docFee: entry.docFee,
      termMonths: entry.termMonths,
      ...(baseOffer.type === 'finance' ? { downPayment: entry.downPayment, apr: entry.apr } : {
        capCostReduction: entry.downPayment,
        otherDueAtSigning: entry.otherDueAtSigning,
        annualMileageAllowance: entry.annualMileageAllowance,
        residualPercent: entry.residualPercent,
        moneyFactor: entry.moneyFactor,
      }),
    } as Offer
    setData((current) => ({
      ...current,
      vehicles: [...current.vehicles, vehicle],
      offers: [...current.offers, offer],
      ui: { ...current.ui, offerFilter: 'all' },
    }))
    setAddDealOpen(false)
    setToast(`${vehicle.make} ${vehicle.model} added to comparison`)
    requestAnimationFrame(() => document.getElementById('offers')?.scrollIntoView({ behavior: 'smooth' }))
  }
  const duplicateOffer = (offer: Offer) => setData((current) => {
    const index = current.offers.findIndex((candidate) => candidate.id === offer.id)
    const copy = { ...offer, id: id('offer'), name: `${offer.name} copy`, favorite: false }
    const offers = [...current.offers]
    offers.splice(index + 1, 0, copy)
    return { ...current, offers }
  })
  const deleteOffer = (offerId: string) => {
    if (!window.confirm('Delete this offer?')) return
    setData((current) => ({ ...current, offers: current.offers.filter((offer) => offer.id !== offerId) }))
  }
  const moveOffer = (offerId: string, direction: -1 | 1) => setData((current) => {
    const from = current.offers.findIndex((offer) => offer.id === offerId)
    const to = from + direction
    if (from < 0 || to < 0 || to >= current.offers.length) return current
    const offers = [...current.offers]
    ;[offers[from], offers[to]] = [offers[to], offers[from]]
    return { ...current, offers }
  })
  const updateVehicle = (updated: Vehicle) => setData((current) => ({ ...current, vehicles: current.vehicles.map((vehicle) => vehicle.id === updated.id ? updated : vehicle) }))
  const addVehicle = () => setData((current) => ({ ...current, vehicles: [...current.vehicles, newVehicle()] }))
  const deleteVehicle = (vehicleId: string) => setData((current) => {
    const remaining = current.vehicles.filter((vehicle) => vehicle.id !== vehicleId)
    if (!remaining.length) return current
    return { ...current, vehicles: remaining, offers: current.offers.map((offer) => offer.vehicleId === vehicleId ? { ...offer, vehicleId: remaining[0].id } : offer) }
  })

  const exportData = () => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `auto-deal-analyzer-${new Date().toISOString().slice(0, 10)}.json`
    anchor.click()
    URL.revokeObjectURL(url)
    setToast('Deal data exported')
  }
  const importData = async (file?: File) => {
    if (!file) return
    try {
      setData(parseImportedData(await file.text()))
      setToast('Deal data imported')
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Could not import that file')
    }
    if (fileInput.current) fileInput.current.value = ''
  }
  const reset = () => {
    if (!window.confirm('Reset all entries to the sample data?')) return
    clearData()
    setData(freshSampleData())
    setToast('Sample data restored')
  }

  return (
    <div className="app-shell">
      <header className="site-header">
        <a href="#top" className="brand"><span className="brand-mark"><Car size={21} /></span><span><strong>Auto Deal</strong><em>Analyzer</em></span></a>
        <nav className={mobileNav ? 'open' : ''}>
          <a href="#results" onClick={() => setMobileNav(false)}>Results</a>
          <a href="#offers" onClick={() => setMobileNav(false)}>Offers</a>
          <a href="#comparison" onClick={() => setMobileNav(false)}>Comparison</a>
          <a href="#charts" onClick={() => setMobileNav(false)}>Charts</a>
          <span className="nav-data-actions"><button onClick={() => { exportData(); setMobileNav(false) }}><ArrowDownToLine size={14} /> Export data</button><button onClick={() => { fileInput.current?.click(); setMobileNav(false) }}><FileJson size={14} /> Import data</button></span>
        </nav>
        <div className="header-actions">
          <button className="button ghost small" onClick={exportData}><ArrowDownToLine size={15} /> Export</button>
          <button className="button ghost small" onClick={() => fileInput.current?.click()}><FileJson size={15} /> Import</button>
          <button className="menu-button" onClick={() => setMobileNav((open) => !open)} aria-label="Toggle navigation">{mobileNav ? <X /> : <Menu />}</button>
          <input ref={fileInput} type="file" accept="application/json,.json" hidden onChange={(event) => importData(event.target.files?.[0])} />
        </div>
      </header>

      <main id="top">
        <section className="hero">
          <div className="hero-copy">
            <div className="status-chip"><ShieldCheck size={14} /> Private by design · saved in your browser</div>
            <h1>Find the deal that<br /><span>actually costs you less.</span></h1>
            <p>Compare every dollar out, every dollar of equity, and every dealer assumption—on the same timeline.</p>
            <div className="hero-actions"><button className="button primary" onClick={() => setAddDealOpen(true)}><Plus size={17} /> Add vehicle + offer</button><a className="button soft" href="#offers">Review your offers <ChevronRight size={17} /></a></div>
          </div>
          <div className="hero-proof">
            <div className="proof-orbit"><span><Sparkles size={15} /></span><div><small>MODEL CHECK</small><strong>{analyses.length} deals normalized</strong></div></div>
            <div className="proof-card">
              <span>Comparison horizon</span><strong>{data.assumptions.horizonMonths / 12}<em> years</em></strong>
              <div className="proof-scale"><i style={{ width: `${Math.min(100, data.assumptions.horizonMonths / 1.2)}%` }} /></div>
              <p>Every selected offer is measured at month {data.assumptions.horizonMonths}, including debt and vehicle value.</p>
            </div>
          </div>
        </section>

        <AssumptionsPanel value={data.assumptions} onChange={(assumptions) => setData((current) => ({ ...current, assumptions }))} />

        <section className="entry-strip">
          <div className="entry-step"><span>01</span><p><strong>Add a vehicle</strong>Year, make, model, trim and expected driving.</p></div>
          <div className="entry-step"><span>02</span><p><strong>Enter its offer</strong>Price, down payment, monthly payment and term.</p></div>
          <div className="entry-step"><span>03</span><p><strong>Compare instantly</strong>Cash flow, equity, warnings and true cost.</p></div>
          <button className="button dark" onClick={() => setAddDealOpen(true)}><Plus size={16} /> Add vehicle + offer</button>
        </section>

        <VehicleManager vehicles={data.vehicles} onChange={updateVehicle} onAdd={addVehicle} onDelete={deleteVehicle} />

        <Results analyses={analyses} offers={selectedOffers} vehicles={data.vehicles} horizon={data.assumptions.horizonMonths} />

        <section className="offers-section" id="offers">
          <div className="section-heading">
            <div><p className="eyebrow">Deal workspace</p><h2>Offer sheets</h2><p>Enter what the dealer gave you. The math updates instantly.</p></div>
            <div className="section-actions">
              <div className="mode-switch"><button className={data.ui.inputMode === 'quick' ? 'active' : ''} onClick={() => setData((current) => ({ ...current, ui: { ...current.ui, inputMode: 'quick' } }))}>Quick entry</button><button className={data.ui.inputMode === 'full' ? 'active' : ''} onClick={() => setData((current) => ({ ...current, ui: { ...current.ui, inputMode: 'full' } }))}>Full deal sheet</button></div>
              <button className="button dark" onClick={() => addOffer('finance')}><Plus size={16} /> Finance</button>
              <button className="button primary" onClick={() => addOffer('lease')}><Plus size={16} /> Lease</button>
              <button className="button add-vehicle-button" onClick={() => setAddDealOpen(true)}><Car size={16} /> New vehicle + offer</button>
            </div>
          </div>
          <div className="filter-bar"><span>Show</span>{(['all', 'lease', 'finance'] as const).map((filter) => <button key={filter} className={data.ui.offerFilter === filter ? 'active' : ''} onClick={() => setData((current) => ({ ...current, ui: { ...current.ui, offerFilter: filter } }))}>{filter === 'all' ? `All ${data.offers.length}` : `${filter === 'lease' ? 'Leases' : 'Finance'} ${data.offers.filter((offer) => offer.type === filter).length}`}</button>)}<small>{selectedOffers.length} selected for comparison</small></div>
          <div className="offer-list">
            {visibleOffers.map((offer) => <OfferCard key={offer.id} offer={offer} vehicle={data.vehicles.find((vehicle) => vehicle.id === offer.vehicleId)} vehicles={data.vehicles} analysis={analysisMap.get(offer.id)} full={data.ui.inputMode === 'full'} onChange={updateOffer} onDuplicate={() => duplicateOffer(offer)} onDelete={() => deleteOffer(offer.id)} onMove={(direction) => moveOffer(offer.id, direction)} />)}
            {!visibleOffers.length ? <div className="panel empty-state"><Car size={24} /><h3>No {data.ui.offerFilter} offers yet</h3><button className="button primary" onClick={() => addOffer(data.ui.offerFilter === 'all' ? 'finance' : data.ui.offerFilter)}>Add an offer</button></div> : null}
          </div>
        </section>

        {analyses.length ? <Suspense fallback={<div className="panel chart-loading">Preparing charts…</div>}><Charts analyses={analyses} offers={selectedOffers} /></Suspense> : null}

        <section className="methodology panel">
          <div><p className="eyebrow">Methodology</p><h2>What the ranking means</h2></div>
          <div className="method-grid"><p><strong>Cash outflow</strong> is money that leaves your bank account. A trade is shown separately because it is an asset, not free cash.</p><p><strong>Net economic cost</strong> adds contributed trade equity, then subtracts the vehicle equity you still own at the horizon.</p><p><strong>Deal score</strong> is relative to the selected offers. Open “Show math” to inspect every component and weight.</p></div>
        </section>
      </main>

      <footer className="site-footer"><div><span className="brand-mark"><Car size={18} /></span><strong>Auto Deal Analyzer</strong></div><p>Estimates are planning tools, not financial or tax advice. Verify every figure with your lender, lessor, and local agencies.</p><button className="button ghost small" onClick={reset}><RotateCcw size={14} /> Reset sample data</button></footer>
      <AddDealModal open={addDealOpen} onClose={() => setAddDealOpen(false)} onSubmit={addVehicleDeal} />
      {toast ? <div className="toast">{toast}</div> : null}
    </div>
  )
}
