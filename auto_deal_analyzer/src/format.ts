export const money = (value: number, digits = 0) => new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', maximumFractionDigits: digits, minimumFractionDigits: digits,
}).format(Number.isFinite(value) ? value : 0)

export const number = (value: number, digits = 0) => new Intl.NumberFormat('en-US', {
  maximumFractionDigits: digits, minimumFractionDigits: digits,
}).format(Number.isFinite(value) ? value : 0)

export const percent = (value: number, digits = 1) => `${number(value, digits)}%`

