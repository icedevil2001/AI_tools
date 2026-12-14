import { beforeEach, describe, expect, it } from 'vitest'
import { freshSampleData } from './sampleData'
import { isAppData, loadData, parseImportedData, saveData } from './storage'

describe('versioned browser storage', () => {
  beforeEach(() => localStorage.clear())

  it('round-trips a valid export', () => {
    const data = freshSampleData()
    const parsed = parseImportedData(JSON.stringify(data))
    expect(parsed).toEqual(data)
    expect(isAppData(parsed)).toBe(true)
  })

  it('rejects invalid and incompatible imports', () => {
    expect(() => parseImportedData('{"schemaVersion":2}')).toThrow(/valid Auto Deal Analyzer/)
    expect(() => parseImportedData('not json')).toThrow()
  })

  it('recovers from corrupted local storage', () => {
    localStorage.setItem('auto-deal-analyzer:v1', '{bad-json')
    expect(loadData().offers).toHaveLength(4)
  })

  it('persists valid app data', () => {
    const data = freshSampleData()
    data.assumptions.horizonMonths = 84
    saveData(data)
    expect(loadData().assumptions.horizonMonths).toBe(84)
  })
})

