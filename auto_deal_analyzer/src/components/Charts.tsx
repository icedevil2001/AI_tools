import { useMemo, useState } from 'react'
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, Line, LineChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import type { Offer, OfferAnalysis } from '../types'
import { money } from '../format'

const colors = ['#10b981', '#f59e0b', '#60a5fa', '#f472b6', '#a78bfa', '#fb7185']

export default function Charts({ analyses, offers }: { analyses: OfferAnalysis[]; offers: Offer[] }) {
  const [cashView, setCashView] = useState<'cash' | 'net'>('cash')
  const offerMap = useMemo(() => new Map(offers.map((offer) => [offer.id, offer])), [offers])
  const cashData = useMemo(() => {
    const horizon = Math.max(...analyses.map((analysis) => analysis.schedule.length), 0)
    return Array.from({ length: horizon }, (_, month) => {
      const row: Record<string, number> = { month }
      analyses.forEach((analysis) => {
        row[analysis.offerId] = cashView === 'cash' ? analysis.schedule[month]?.cumulativeCash ?? 0 : analysis.schedule[month]?.netCost ?? 0
      })
      return row
    })
  }, [analyses, cashView])
  const costData = analyses.map((analysis) => ({
    name: offerMap.get(analysis.offerId)?.name ?? analysis.offerId,
    'Net cost': analysis.netEconomicCost,
    'Cash out': analysis.cashOutflow,
    'Upfront': analysis.upfrontCash,
  }))
  const breakdownData = analyses.map((analysis) => ({ name: offerMap.get(analysis.offerId)?.name ?? analysis.offerId, ...analysis.breakdown }))
  const tickMoney = (value: number) => `$${Math.round(value / 1_000)}k`

  return (
    <section className="chart-grid" id="charts">
      <div className="panel chart-panel chart-wide">
        <div className="chart-heading"><div><p className="eyebrow">Month by month</p><h3>{cashView === 'cash' ? 'Cumulative cash spent' : 'Net cost after equity'}</h3></div><div className="mode-switch compact"><button className={cashView === 'cash' ? 'active' : ''} onClick={() => setCashView('cash')}>Cash flow</button><button className={cashView === 'net' ? 'active' : ''} onClick={() => setCashView('net')}>After equity</button></div></div>
        <div className="chart-canvas">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={cashData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 5" stroke="#d9e2dc" vertical={false} />
              <XAxis dataKey="month" tick={{ fill: '#718078', fontSize: 11 }} axisLine={false} tickLine={false} />
              <YAxis tickFormatter={tickMoney} tick={{ fill: '#718078', fontSize: 11 }} axisLine={false} tickLine={false} width={50} />
              <Tooltip formatter={(value) => money(Number(value))} labelFormatter={(label) => `Month ${label}`} contentStyle={{ borderRadius: 12, borderColor: '#d9e2dc' }} />
              <Legend wrapperStyle={{ fontSize: 11 }} formatter={(id) => offerMap.get(String(id))?.name ?? id} />
              {analyses.map((analysis, index) => <Line key={analysis.offerId} type="monotone" dataKey={analysis.offerId} stroke={colors[index % colors.length]} strokeWidth={2.5} dot={false} />)}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
      <div className="panel chart-panel">
        <div className="chart-heading"><div><p className="eyebrow">Same horizon</p><h3>True cost vs cash out</h3></div></div>
        <div className="chart-canvas">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={costData} margin={{ top: 8, right: 8, left: 0, bottom: 28 }}>
              <CartesianGrid strokeDasharray="3 5" stroke="#d9e2dc" vertical={false} />
              <XAxis dataKey="name" tick={{ fill: '#718078', fontSize: 10 }} axisLine={false} tickLine={false} angle={-12} textAnchor="end" interval={0} />
              <YAxis tickFormatter={tickMoney} tick={{ fill: '#718078', fontSize: 11 }} axisLine={false} tickLine={false} width={48} />
              <Tooltip formatter={(value) => money(Number(value))} contentStyle={{ borderRadius: 12, borderColor: '#d9e2dc' }} />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar dataKey="Net cost" fill="#10b981" radius={[5, 5, 0, 0]} />
              <Bar dataKey="Cash out" fill="#cbd5cf" radius={[5, 5, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
      <div className="panel chart-panel">
        <div className="chart-heading"><div><p className="eyebrow">Where it goes</p><h3>Cost breakdown</h3></div></div>
        <div className="chart-canvas">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={breakdownData} margin={{ top: 8, right: 8, left: 0, bottom: 28 }}>
              <CartesianGrid strokeDasharray="3 5" stroke="#d9e2dc" vertical={false} />
              <XAxis dataKey="name" tick={{ fill: '#718078', fontSize: 10 }} axisLine={false} tickLine={false} angle={-12} textAnchor="end" interval={0} />
              <YAxis tickFormatter={tickMoney} tick={{ fill: '#718078', fontSize: 11 }} axisLine={false} tickLine={false} width={48} />
              <Tooltip formatter={(value) => money(Number(value))} contentStyle={{ borderRadius: 12, borderColor: '#d9e2dc' }} />
              <Bar dataKey="depreciation" stackId="cost" fill="#10b981" />
              <Bar dataKey="financing" stackId="cost" fill="#f59e0b" />
              <Bar dataKey="taxes" stackId="cost" fill="#60a5fa" />
              <Bar dataKey="fees" stackId="cost" fill="#a78bfa" />
              <Bar dataKey="operating" stackId="cost" fill="#f472b6" />
              <Bar dataKey="mileageAndWear" stackId="cost" fill="#fb7185" radius={[5, 5, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
      {analyses.some((analysis) => analysis.type === 'finance') ? (
        <div className="panel chart-panel chart-wide">
          <div className="chart-heading"><div><p className="eyebrow">Ownership position</p><h3>Vehicle value vs remaining loan</h3></div></div>
          <div className="chart-canvas">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={cashData.map((row, month) => {
                const next: Record<string, number> = { month }
                analyses.filter((a) => a.type === 'finance').forEach((analysis) => {
                  next[`${analysis.offerId}-value`] = analysis.schedule[month]?.vehicleValue ?? 0
                  next[`${analysis.offerId}-balance`] = analysis.schedule[month]?.remainingBalance ?? 0
                })
                return next
              })} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 5" stroke="#d9e2dc" vertical={false} />
                <XAxis dataKey="month" tick={{ fill: '#718078', fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={tickMoney} tick={{ fill: '#718078', fontSize: 11 }} axisLine={false} tickLine={false} width={50} />
                <Tooltip formatter={(value) => money(Number(value))} labelFormatter={(label) => `Month ${label}`} contentStyle={{ borderRadius: 12, borderColor: '#d9e2dc' }} />
                {analyses.filter((a) => a.type === 'finance').flatMap((analysis, index) => [
                  <Area key={`${analysis.offerId}-v`} type="monotone" name={`${offerMap.get(analysis.offerId)?.name} value`} dataKey={`${analysis.offerId}-value`} stroke={colors[index % colors.length]} fill={colors[index % colors.length]} fillOpacity={0.10} strokeWidth={2} />,
                  <Line key={`${analysis.offerId}-b`} type="monotone" name={`${offerMap.get(analysis.offerId)?.name} balance`} dataKey={`${analysis.offerId}-balance`} stroke={colors[(index + 2) % colors.length]} strokeDasharray="5 4" dot={false} />,
                ])}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      ) : null}
    </section>
  )
}

