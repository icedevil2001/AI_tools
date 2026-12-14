import { AlertTriangle, ArrowRight, Award, BadgeDollarSign, CheckCircle2, ChevronDown, Landmark, ShieldAlert, Sparkles, WalletCards } from 'lucide-react'
import type { Offer, OfferAnalysis, Vehicle } from '../types'
import { money, number, percent } from '../format'

export default function Results({ analyses, offers, vehicles, horizon }: {
  analyses: OfferAnalysis[]; offers: Offer[]; vehicles: Vehicle[]; horizon: number
}) {
  const offerMap = new Map(offers.map((offer) => [offer.id, offer]))
  const vehicleMap = new Map(vehicles.map((vehicle) => [vehicle.id, vehicle]))
  const complete = analyses.filter((analysis) => !analysis.incompleteHorizon)
  const pool = complete.length ? complete : analyses
  const byCost = [...pool].sort((a, b) => a.netEconomicCost - b.netEconomicCost)
  const byCash = [...pool].sort((a, b) => a.cashOutflow - b.cashOutflow)
  const byPayment = [...pool].sort((a, b) => a.monthlyPayment - b.monthlyPayment)
  const winner = byCost[0]
  if (!winner) return <section className="panel empty-state"><Sparkles size={24} /><h2>Select at least one offer</h2><p>Your equal-horizon analysis will appear here.</p></section>
  const winnerOffer = offerMap.get(winner.offerId)!
  const winnerVehicle = vehicleMap.get(winnerOffer.vehicleId)
  const runnerUp = byCost[1]
  const savings = runnerUp ? runnerUp.netEconomicCost - winner.netEconomicCost : 0
  const cashWinner = byCash[0]
  const paymentWinner = byPayment[0]
  const financeWinner = byCost.find((analysis) => analysis.type === 'finance')
  const leaseWinner = byCost.find((analysis) => analysis.type === 'lease')
  const label = (analysis?: OfferAnalysis) => analysis ? offerMap.get(analysis.offerId)?.name ?? '—' : '—'

  return (
    <>
      <section className="winner-card" id="results">
        <div className="winner-kicker"><Award size={16} /> Best overall · {horizon / 12}-year view</div>
        <div className="winner-layout">
          <div>
            <p className="winner-vehicle">{winnerVehicle ? `${winnerVehicle.year} ${winnerVehicle.make} ${winnerVehicle.model}` : winnerOffer.name}</p>
            <h2>{winnerOffer.name}</h2>
            <p className="winner-explanation">
              This {winner.type} offer has the lowest projected net economic cost at <strong>{money(winner.netEconomicCost)}</strong>.
              {runnerUp ? <> It leaves you about <strong>{money(savings)}</strong> better off than {label(runnerUp)} over the same period.</> : null}
              {winner.offerId !== paymentWinner?.offerId ? <> Its payment is higher than the cheapest monthly option, so affordability may still point you elsewhere.</> : null}
            </p>
          </div>
          <div className="winner-number"><span>Projected advantage</span><strong>{runnerUp ? money(savings) : 'Only offer'}</strong><small>{runnerUp ? `${money(savings / Math.max(1, horizon))} per month` : 'Add another offer to compare'}</small></div>
        </div>
        <div className="winner-breakdown">
          <div><WalletCards size={17} /><span>Lowest cash outflow<strong>{label(cashWinner)}</strong></span><em>{money(cashWinner?.cashOutflow ?? 0)}</em></div>
          <div><Landmark size={17} /><span>Lowest net cost<strong>{label(winner)}</strong></span><em>{money(winner.netEconomicCost)}</em></div>
          <div><BadgeDollarSign size={17} /><span>Lowest payment<strong>{label(paymentWinner)}</strong></span><em>{money(paymentWinner?.monthlyPayment ?? 0)}/mo</em></div>
        </div>
      </section>

      <section className="result-stats">
        <MiniWinner title="Best finance" value={label(financeWinner)} amount={financeWinner ? money(financeWinner.netEconomicCost) : 'No finance offers'} />
        <MiniWinner title="Best lease" value={label(leaseWinner)} amount={leaseWinner ? money(leaseWinner.netEconomicCost) : 'No lease offers'} />
        <MiniWinner title="Lowest upfront" value={label([...pool].sort((a, b) => a.upfrontCash - b.upfrontCash)[0])} amount={money([...pool].sort((a, b) => a.upfrontCash - b.upfrontCash)[0]?.upfrontCash ?? 0)} />
        <MiniWinner title="Highest deal score" value={label([...pool].sort((a, b) => b.score - a.score)[0])} amount={`${Math.round([...pool].sort((a, b) => b.score - a.score)[0]?.score ?? 0)} / 100`} />
      </section>

      <section className="dashboard-grid">
        <div className="panel leaderboard">
          <div className="panel-heading"><div className="icon-box"><Award size={19} /></div><div><p className="eyebrow">True-cost order</p><h2>Deal leaderboard</h2></div></div>
          <div className="leader-list">
            {byCost.map((analysis, index) => (
              <div className="leader-row" key={analysis.offerId}>
                <span className={`rank rank-${index + 1}`}>{index + 1}</span>
                <div><strong>{label(analysis)}</strong><small>{analysis.type} · {money(analysis.effectiveMonthlyCost)}/effective month</small></div>
                <div className="leader-cost"><strong>{money(analysis.netEconomicCost)}</strong><small>{index === 0 ? 'best' : `+${money(analysis.netEconomicCost - winner.netEconomicCost)}`}</small></div>
                <span className="score-pill">{Math.round(analysis.score)}</span>
              </div>
            ))}
          </div>
          <p className="panel-footnote">Ranked by net economic cost. The score reflects your selected priority and is shown separately.</p>
        </div>
        <WarningPanel analyses={analyses} offers={offers} />
      </section>

      <ComparisonTable analyses={analyses} offers={offers} vehicles={vehicles} />

      <section className="transparency-grid">
        {analyses.map((analysis) => (
          <details className="panel math-card" key={analysis.offerId}>
            <summary><span><CheckCircle2 size={17} /> Show math · {label(analysis)}</span><ChevronDown size={16} /></summary>
            <ol>{analysis.math.map((line) => <li key={line}>{line}</li>)}</ol>
            <div className="score-components"><p className="eyebrow">Score composition</p>{analysis.scoreComponents.map((component) => <div key={component.key}><span>{component.label} · {component.weight}%</span><span className="meter"><i style={{ width: `${component.score}%` }} /></span><strong>{Math.round(component.score)}</strong></div>)}</div>
          </details>
        ))}
      </section>
    </>
  )
}

function MiniWinner({ title, value, amount }: { title: string; value: string; amount: string }) {
  return <div className="mini-winner"><span>{title}</span><strong>{value}</strong><small>{amount}</small></div>
}

function WarningPanel({ analyses, offers }: { analyses: OfferAnalysis[]; offers: Offer[] }) {
  const offerMap = new Map(offers.map((offer) => [offer.id, offer]))
  const items = analyses.flatMap((analysis) => analysis.warnings.map((warning) => ({ ...warning, offer: offerMap.get(analysis.offerId)?.name ?? 'Offer' })))
  return (
    <div className="panel warning-panel">
      <div className="panel-heading"><div className="icon-box amber"><ShieldAlert size={19} /></div><div><p className="eyebrow">Deal audit</p><h2>{items.length ? `${items.length} items to review` : 'Quotes look clean'}</h2></div></div>
      <div className="warning-list">
        {items.length ? items.slice(0, 6).map((warning, index) => <div className="warning-row" key={`${warning.offer}-${warning.title}-${index}`}><AlertTriangle size={16} /><div><strong>{warning.title}<span>{warning.offer}</span></strong><p>{warning.detail}</p></div></div>) : <div className="clean-state"><CheckCircle2 size={24} /><p>No rules-based concerns found in the selected offers.</p></div>}
      </div>
      {items.length > 6 ? <p className="panel-footnote">+ {items.length - 6} more warnings appear on their offer cards.</p> : null}
    </div>
  )
}

function ComparisonTable({ analyses, offers, vehicles }: { analyses: OfferAnalysis[]; offers: Offer[]; vehicles: Vehicle[] }) {
  const offerMap = new Map(offers.map((offer) => [offer.id, offer]))
  const vehicleMap = new Map(vehicles.map((vehicle) => [vehicle.id, vehicle]))
  const rows: Array<{ label: string; value: (a: OfferAnalysis) => string; lower?: boolean; higher?: boolean }> = [
    { label: 'Vehicle', value: (a) => { const offer = offerMap.get(a.offerId); const vehicle = offer ? vehicleMap.get(offer.vehicleId) : undefined; return vehicle ? `${vehicle.year} ${vehicle.make} ${vehicle.model}` : '—' } },
    { label: 'Offer type', value: (a) => a.type.toUpperCase() },
    { label: 'Dealer discount', value: (a) => `${money(a.dealerDiscount)} · ${percent(a.dealerDiscountPercent)}`, higher: true },
    { label: 'Monthly payment', value: (a) => money(a.monthlyPayment), lower: true },
    { label: 'Effective monthly cost', value: (a) => money(a.effectiveMonthlyCost), lower: true },
    { label: 'Upfront cash + trade', value: (a) => money(a.upfrontCash), lower: true },
    { label: 'Cash outflow', value: (a) => money(a.cashOutflow), lower: true },
    { label: 'Interest / rent', value: (a) => money(a.totalInterestOrRent), lower: true },
    { label: 'Taxes', value: (a) => money(a.taxes), lower: true },
    { label: 'Fees', value: (a) => money(a.fees), lower: true },
    { label: 'Remaining loan', value: (a) => money(a.remainingBalance), lower: true },
    { label: 'Vehicle value', value: (a) => money(a.vehicleValue), higher: true },
    { label: 'Ending equity', value: (a) => money(a.equity), higher: true },
    { label: 'Net economic cost', value: (a) => money(a.netEconomicCost), lower: true },
    { label: 'Present-value cost', value: (a) => money(a.presentValueCost), lower: true },
    { label: 'Cost per mile', value: (a) => money(a.costPerMile, 2), lower: true },
    { label: 'Deal score', value: (a) => `${number(a.score)} / 100`, higher: true },
  ]
  const numericFor = (label: string, a: OfferAnalysis) => ({
    'Dealer discount': a.dealerDiscountPercent, 'Monthly payment': a.monthlyPayment, 'Effective monthly cost': a.effectiveMonthlyCost,
    'Upfront cash + trade': a.upfrontCash, 'Cash outflow': a.cashOutflow, 'Interest / rent': a.totalInterestOrRent,
    Taxes: a.taxes, Fees: a.fees, 'Remaining loan': a.remainingBalance, 'Vehicle value': a.vehicleValue,
    'Ending equity': a.equity, 'Net economic cost': a.netEconomicCost, 'Present-value cost': a.presentValueCost,
    'Cost per mile': a.costPerMile, 'Deal score': a.score,
  } as Record<string, number>)[label]
  return (
    <section className="panel comparison-panel" id="comparison">
      <div className="panel-heading"><div className="icon-box"><ArrowRight size={19} /></div><div><p className="eyebrow">Side by side</p><h2>Full comparison</h2></div></div>
      <div className="table-scroll"><table><thead><tr><th>Metric</th>{analyses.map((analysis) => <th key={analysis.offerId}><span className={`type-badge ${analysis.type}`}>{analysis.type}</span>{offerMap.get(analysis.offerId)?.name}</th>)}</tr></thead>
        <tbody>{rows.map((row) => {
          const values = analyses.map((a) => numericFor(row.label, a)).filter((v) => v !== undefined)
          const best = row.lower ? Math.min(...values) : row.higher ? Math.max(...values) : undefined
          const worst = row.lower ? Math.max(...values) : row.higher ? Math.min(...values) : undefined
          return <tr key={row.label}><th>{row.label}</th>{analyses.map((analysis) => { const value = numericFor(row.label, analysis); const className = value === undefined || best === worst ? '' : value === best ? 'cell-best' : value === worst ? 'cell-worst' : 'cell-mid'; return <td className={className} key={analysis.offerId}>{className === 'cell-best' ? <span className="a11y-rank">Best · </span> : className === 'cell-worst' ? <span className="a11y-rank">Highest · </span> : null}{row.value(analysis)}</td> })}</tr>
        })}</tbody>
      </table></div>
    </section>
  )
}

