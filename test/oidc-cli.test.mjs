import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveCliIdentity } from '../scripts/lib/oidc-cli.mjs'
const oidcConfig = {
  AUTH_MODE: 'oidc',
  OIDC_ISSUER: 'https://id.example.cl',
}
test('CLI bootstrap/assign valida emisor confiable y conserva el sujeto exacto', () => {
  assert.deepEqual(
    resolveCliIdentity(
      { issuer: 'https://id.example.cl', subject: 'Sub-Case' },
      oidcConfig,
      { required: true },
    ),
    { issuer: 'https://id.example.cl', subject: 'Sub-Case' },
  )
  assert.throws(
    () =>
      resolveCliIdentity(
        { issuer: 'https://otro.example', subject: 'sub' },
        oidcConfig,
        { required: true },
      ),
    /Emisor no coincide con OIDC_ISSUER/,
  )
  assert.throws(
    () =>
      resolveCliIdentity(
        { issuer: 'https://id.example.cl', subject: 'Sub-Case' },
        { AUTH_MODE: 'oidc', OIDC_ISSUER: 'https://ID.example.cl' },
        { required: true },
      ),
    /Emisor no coincide con OIDC_ISSUER/,
  )
  assert.throws(
    () => resolveCliIdentity({}, oidcConfig, { required: true }),
    /Usa --issuer y --subject/,
  )
  assert.throws(
    () =>
      resolveCliIdentity(
        { issuer: 'https://id.example.cl' },
        oidcConfig,
        { required: true },
      ),
    /Usa --issuer y --subject juntos/,
  )
  assert.equal(resolveCliIdentity({}, oidcConfig), null)
  assert.equal(
    resolveCliIdentity({}, oidcConfig, { required: false }),
    null,
  )
  assert.deepEqual(
    resolveCliIdentity(
      { issuer: 'https://id.example.cl', subject: 'sub' },
      { AUTH_MODE: 'local', OIDC_ISSUER: undefined },
    ),
    { issuer: 'https://id.example.cl', subject: 'sub' },
  )
  assert.throws(
    () =>
      resolveCliIdentity(
        { issuer: 'https://otro.example', subject: 'sub' },
        { AUTH_MODE: 'local', OIDC_ISSUER: 'https://id.example.cl' },
      ),
    /Emisor no coincide con OIDC_ISSUER/,
  )
})
