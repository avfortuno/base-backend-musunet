import { test } from 'node:test'
import assert from 'node:assert/strict'
process.env.DB_HOST = '127.0.0.1'
process.env.DB_NAME = 'musunet_test'
process.env.DB_USER = 'usuario'
process.env.DB_PASSWORD = 'clave'
process.env.JWT_SECRET = 'x'.repeat(32)
process.env.JWT_ISSUER = 'emisor'
process.env.JWT_AUDIENCE = 'audiencia'
process.env.NODE_ENV = 'test'
const { parseConfig } = await import('../src/config.ts')
const base = {
  DB_HOST: '127.0.0.1',
  DB_NAME: 'musunet_test',
  DB_USER: 'usuario',
  DB_PASSWORD: 'clave',
  JWT_SECRET: 'x'.repeat(32),
  JWT_ISSUER: 'emisor',
  JWT_AUDIENCE: 'audiencia',
  NODE_ENV: 'test',
}
test('AUTH_MODE ausente equivale a local y ignora OIDC vacío', () => {
  const config = parseConfig({
    ...base,
    OIDC_ISSUER: '',
    OIDC_CLIENT_ID: '',
    OIDC_CLIENT_SECRET: '',
    OIDC_REDIRECT_URI: '',
  })
  assert.equal(config.AUTH_MODE, 'local')
  assert.equal(config.OIDC_ISSUER, undefined)
})
test('AUTH_MODE inválido o proveedor OIDC incompleto impide arrancar', () => {
  assert.throws(() => parseConfig({ ...base, AUTH_MODE: 'otro' }))
  assert.throws(() => parseConfig({ ...base, AUTH_MODE: 'oidc' }))
  assert.throws(() =>
    parseConfig({
      ...base,
      AUTH_MODE: 'oidc',
      OIDC_ISSUER: 'https://id.example.cl',
      OIDC_CLIENT_ID: 'cliente',
      OIDC_REDIRECT_URI: 'https://api.example.cl/api/auth/oidc/callback',
    }),
  )
})
test('OIDC válido exige HTTPS en producción', () => {
  const oidc = {
    ...base,
    AUTH_MODE: 'oidc',
    OIDC_ISSUER: 'https://id.example.cl',
    OIDC_CLIENT_ID: 'cliente',
    OIDC_CLIENT_SECRET: 'secreto-cliente',
    OIDC_REDIRECT_URI: 'https://api.example.cl/api/auth/oidc/callback',
  }
  const config = parseConfig(oidc)
  assert.equal(config.AUTH_MODE, 'oidc')
  assert.equal(config.OIDC_SCOPE, 'openid email profile')
  const localHttp = parseConfig({
    ...oidc,
    NODE_ENV: 'test',
    OIDC_ISSUER: 'http://127.0.0.1:4000/oidc',
    OIDC_REDIRECT_URI: 'http://127.0.0.1:4001/api/auth/oidc/callback',
  })
  assert.equal(localHttp.AUTH_MODE, 'oidc')
  assert.throws(() =>
    parseConfig({
      ...oidc,
      NODE_ENV: 'production',
      OIDC_ISSUER: 'http://id.example.cl',
    }),
  )
  assert.throws(() =>
    parseConfig({ ...base, NODE_ENV: 'production', DB_TRUST_CERT: 'true' }),
  )
})
