import { z } from 'zod'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function isValidEmail(value: string) {
  if (value.length > 254) return false
  const at = value.lastIndexOf('@')
  return at > 0 && at <= 64 && EMAIL.test(value)
}

export const email = z
  .string()
  .trim()
  .max(254)
  .refine(isValidEmail, 'Correo inválido')
  .transform((value) => value.toLowerCase())

export function rutDv(body: string) {
  let sum = 0
  let factor = 2
  for (let i = body.length - 1; i >= 0; i--) {
    sum += Number(body[i]) * factor
    factor = factor === 7 ? 2 : factor + 1
  }
  const result = 11 - (sum % 11)
  return result === 11 ? '0' : result === 10 ? 'K' : String(result)
}

export function normalizeRut(value: string) {
  const clean = value.replace(/[.\-\s]/g, '').toUpperCase()
  if (!/^\d{7,8}[0-9K]$/.test(clean)) return null
  const body = clean.slice(0, -1)
  const dv = clean.slice(-1)
  return rutDv(body) === dv ? body + '-' + dv : null
}

export const rut = z
  .string()
  .trim()
  .max(12)
  .refine((value) => normalizeRut(value) !== null, 'RUT inválido')
  .transform((value) => normalizeRut(value)!)

export function normalizePhone(value: string) {
  const clean = value.replace(/[\s().-]/g, '')
  if (!/^\+?\d{8,15}$/.test(clean)) return null
  return clean
}

export const phone = z
  .string()
  .trim()
  .max(24)
  .refine((value) => normalizePhone(value) !== null, 'Teléfono inválido')
  .transform((value) => normalizePhone(value)!)

export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida')
  .refine((value) => {
    const [year, month, day] = value.split('-').map(Number)
    if (year < 1900 || year > 2100) return false
    const date = new Date(Date.UTC(year, month - 1, day))
    return (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    )
  }, 'Fecha inválida')

export function isValidDateTime(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(value))
    return false
  const date = new Date(value)
  return (
    !Number.isNaN(date.getTime()) &&
    date.getUTCFullYear() >= 1900 &&
    date.getUTCFullYear() <= 2100
  )
}

export const isoDateTime = z
  .string()
  .trim()
  .max(40)
  .refine(isValidDateTime, 'Fecha y hora inválidas')

export const amount = z
  .number()
  .finite('Monto inválido')
  .min(-999_999_999_999.99, 'Monto fuera de rango')
  .max(999_999_999_999.99, 'Monto fuera de rango')
  .refine(
    (value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6,
    'Monto con más de dos decimales',
  )

export const positiveAmount = amount.refine(
  (value) => value >= 0,
  'Monto negativo',
)
