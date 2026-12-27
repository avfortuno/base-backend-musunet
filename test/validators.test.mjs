import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  amount,
  email,
  isoDate,
  isoDateTime,
  normalizePhone,
  normalizeRut,
  phone,
  positiveAmount,
  rut,
} from '../src/validators/common.ts'
import {
  hashPassword,
  verifyPassword,
} from '../src/auth/password.ts'
test('correo, RUT y teléfono normalizan y rechazan valores inválidos', () => {
  assert.equal(email.parse(' Persona@Ejemplo.CL '), 'persona@ejemplo.cl')
  assert.equal(email.safeParse('sin-arroba').success, false)
  assert.equal(email.safeParse('a@b').success, false)
  assert.equal(email.safeParse('x'.repeat(250) + '@a.cl').success, false)
  assert.equal(rut.parse('12.345.678-5'), '12345678-5')
  assert.equal(rut.safeParse('12345678-K').success, false)
  assert.equal(normalizeRut('12345678-5'), '12345678-5')
  assert.equal(normalizeRut('12345678-9'), null)
  assert.equal(normalizeRut('123'), null)
  assert.equal(phone.parse('+56 9 1234 5678'), '+56912345678')
  assert.equal(normalizePhone('(56) 912345678'), '56912345678')
  assert.equal(phone.safeParse('123').success, false)
  assert.equal(phone.safeParse('+1234567890123456').success, false)
})
test('fechas ISO y fechas-hora con límites', () => {
  assert.equal(isoDate.parse('2024-02-29'), '2024-02-29')
  assert.equal(isoDate.safeParse('2023-02-29').success, false)
  assert.equal(isoDate.safeParse('1899-12-31').success, false)
  assert.equal(isoDate.safeParse('2101-01-01').success, false)
  assert.equal(isoDate.safeParse('2024-13-01').success, false)
  assert.equal(
    isoDateTime.parse('2026-12-27T12:30:00Z'),
    '2026-12-27T12:30:00Z',
  )
  assert.equal(
    isoDateTime.safeParse('2026-12-27T12:30:00-03:00').success,
    true,
  )
  assert.equal(isoDateTime.safeParse('sin-fecha').success, false)
  assert.equal(isoDateTime.safeParse('2026-12-27T12:30:00').success, false)
})
test('montos con límites y dos decimales', () => {
  assert.equal(amount.parse(1250.5), 1250.5)
  assert.equal(amount.safeParse(-0.01).success, true)
  assert.equal(amount.safeParse(12.345).success, false)
  assert.equal(amount.safeParse(Number.NaN).success, false)
  assert.equal(amount.safeParse(Infinity).success, false)
  assert.equal(amount.safeParse(1_000_000_000_000).success, false)
  assert.equal(positiveAmount.safeParse(0).success, true)
  assert.equal(positiveAmount.safeParse(-1).success, false)
})
test('hash adaptativo con sal individual verifica contraseña', async () => {
  const first = await hashPassword('ClaveSegura123')
  const second = await hashPassword('ClaveSegura123')
  assert.match(first, /^scrypt\$32768\$8\$1\$/)
  assert.notEqual(first, second)
  assert.equal(await verifyPassword('ClaveSegura123', first), true)
  assert.equal(await verifyPassword('ClaveSegura123', second), true)
  assert.equal(await verifyPassword('OtraClave123', first), false)
  assert.equal(await verifyPassword('ClaveSegura123', 'formato-invalido'), false)
  assert.equal(
    await verifyPassword('ClaveSegura123', 'scrypt$1$1$1$YQ$Yg'),
    false,
  )
})
