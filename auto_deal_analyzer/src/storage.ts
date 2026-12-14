import type { AppData } from './types'
import { freshSampleData } from './sampleData'

const STORAGE_KEY = 'auto-deal-analyzer:v1'

export function isAppData(value: unknown): value is AppData {
  if (!value || typeof value !== 'object') return false
  const data = value as Partial<AppData>
  return data.schemaVersion === 1 && !!data.assumptions && Array.isArray(data.vehicles) && Array.isArray(data.offers) &&
    data.offers.every((offer) => !!offer && typeof offer === 'object' && ((offer as { type?: string }).type === 'finance' || (offer as { type?: string }).type === 'lease'))
}

export function loadData(): AppData {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return freshSampleData()
    const parsed: unknown = JSON.parse(raw)
    return isAppData(parsed) ? parsed : freshSampleData()
  } catch {
    return freshSampleData()
  }
}

export function saveData(data: AppData): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
}

export function parseImportedData(raw: string): AppData {
  const parsed: unknown = JSON.parse(raw)
  if (!isAppData(parsed)) throw new Error('This file is not a valid Auto Deal Analyzer export.')
  return parsed
}

export function clearData(): void {
  localStorage.removeItem(STORAGE_KEY)
}

