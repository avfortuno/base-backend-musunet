import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomBytes, createHash } from 'node:crypto'
import express from 'express'
import { SignJWT, exportJWK, generateKeyPair, jwtVerify } from 'jose'
import { appFactory } from '../src/app.ts'
import { createOidcRuntime } from '../src/auth/oidc.ts'
import { FakeDb } from './support/fake-db.mjs'
const auth = {
  issuer: 'musunet-test',
  audience: 'musunet-api',
  secret: randomBytes(32).toString('hex'),
}
const secret = new TextEncoder().encode(auth.secret)
const clientId = 'cliente-test'
const clientSecret = 'secreto-cliente'
const redirectUri = 'http://127.0.0.1:9999/api/auth/oidc/callback'
const { publicKey, privateKey } = await generateKeyPair('RS256')
const { privateKey: wrongPrivateKey } = await generateKeyPair('RS256')
const publicJwk = await exportJWK(publicKey)
publicJwk.kid = 'test-key'
publicJwk.alg = 'RS256'
publicJwk.use = 'sig'
async function startProvider() {
  const codes = new Map()
  let sequence = 0
  let issuer
  const app = express()
  app.get('/oidc/.well-known/openid-configuration', (_, res) => {
    res.json({
      issuer,
      authorization_endpoint: issuer + '/authorize',
      token_endpoint: issuer + '/token',
      jwks_uri: issuer + '/jwks',
      response_types_supported: ['code'],
      subject_types_supported: ['public'],
      id_token_signing_alg_values_supported: ['RS256'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: [
        'client_secret_basic',
        'client_secret_post',
      ],
    })
  })
  app.get('/oidc/jwks', (_, res) => {
    res.json({ keys: [publicJwk] })
  })
  app.post('/oidc/token', express.urlencoded({ extended: false }), async (req, res) => {
    let suppliedId = req.body.client_id
    let suppliedSecret = req.body.client_secret
    const header = req.get('authorization') ?? ''
    if (/^Basic /i.test(header)) {
      const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8')
      const index = decoded.indexOf(':')
      suppliedId = decoded.slice(0, index)
      suppliedSecret = decoded.slice(index + 1)
    }
    if (suppliedId !== clientId || suppliedSecret !== clientSecret) {
      res.status(401).json({ error: 'invalid_client' })
      return
    }
    const record = codes.get(req.body.code)
    if (!record) {
      res.status(400).json({ error: 'invalid_grant' })
      return
    }
    codes.delete(req.body.code)
    const challenge = createHash('sha256')
      .update(String(req.body.code_verifier ?? ''))
      .digest('base64url')
    if (
      challenge !== record.codeChallenge ||
      String(req.body.redirect_uri ?? '') !== record.redirectUri
    ) {
      res.status(400).json({ error: 'invalid_grant' })
      return
    }
    const extra = record.claims ?? {}
    const claims = { nonce: record.nonceOverride ?? record.nonce, ...extra }
    const idToken = await new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setIssuer(record.issuerOverride ?? issuer)
      .setAudience(record.audience ?? clientId)
      .setSubject(record.sub)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(record.wrongSignature ? wrongPrivateKey : privateKey)
    res.json({
      token_type: 'Bearer',
      access_token: 'access-' + record.sub,
      expires_in: 300,
      id_token: idToken,
    })
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  issuer = base + '/oidc'
  return {
    issuer,
    issueCode(record) {
      const code = 'code-' + ++sequence
      codes.set(code, record)
      return code
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}
function seed(issuer) {
  return {
    users: [
      {
        id: 1,
        email: 'oidc@ejemplo.cl',
        nombre: 'OIDC',
        password_hash: 'hash-sintetico',
        activo: true,
      },
    ],
    roles: [
      {
        id: 7,
        nombre: 'operador',
        activo: true,
        esAdmin: false,
        privilegios: ['POST /api/items/table'],
      },
    ],
    userRoles: [{ usuario_id: 1, rol_id: 7 }],
    identities: [
      {
        id: 1,
        usuario_id: 1,
        emisor: issuer,
        sujeto: 'sub-123',
        activo: true,
      },
    ],
    items: [{ id: 1, nombre: 'Árbol' }],
    nextId: { users: 2, roles: 8, identities: 2, items: 2 },
  }
}
async function start(app) {
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    base: 'http://127.0.0.1:' + server.address().port,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}
function setCookieHeaders(response) {
  if (typeof response.headers.getSetCookie === 'function')
    return response.headers.getSetCookie()
  const raw = response.headers.get('set-cookie')
  return raw ? [raw] : []
}
function namedCookie(response, name) {
  return (
    setCookieHeaders(response).find((entry) => entry.startsWith(name + '=')) ??
    null
  )
}
function cookieOf(response, name = 'musunet_oidc') {
  const raw = namedCookie(response, name)
  return raw ? raw.split(';')[0] : null
}
async function begin(base) {
  const response = await fetch(base + '/api/auth/oidc/start', {
    redirect: 'manual',
  })
  assert.equal(response.status, 302)
  const location = response.headers.get('location')
  assert.ok(location)
  const browserRaw = namedCookie(response, 'musunet_oidc_browser')
  assert.ok(browserRaw)
  assert.match(browserRaw, /HttpOnly/)
  assert.match(browserRaw, /Secure/)
  assert.match(browserRaw, /SameSite=Lax/)
  assert.match(browserRaw, /Path=\/api\/auth\/oidc\/callback/)
  assert.match(browserRaw, /Max-Age=600/)
  return {
    response,
    url: new URL(location),
    browserRaw,
    browserCookie: browserRaw.split(';')[0],
  }
}
async function callback(base, code, state, browserCookie) {
  const headers = {}
  if (browserCookie) headers.cookie = browserCookie
  return fetch(
    base + '/api/auth/oidc/callback?code=' + encodeURIComponent(code) +
      '&state=' + encodeURIComponent(state),
    { redirect: 'manual', headers },
  )
}
async function exchange(base, cookie, origin = 'http://localhost:4200', type = 'application/json') {
  const headers = { origin, 'content-type': type }
  if (cookie) headers.cookie = cookie
  const response = await fetch(base + '/api/auth/oidc/exchange', {
    method: 'POST',
    headers,
    body: '{}',
  })
  return { status: response.status, headers: response.headers, body: await response.json() }
}
async function setup() {
  const provider = await startProvider()
  const runtime = await createOidcRuntime({
    issuer: provider.issuer,
    clientId,
    clientSecret,
    redirectUri,
    scope: 'openid email profile',
    allowInsecure: true,
  })
  const db = new FakeDb(seed(provider.issuer))
  const app = appFactory(db, auth, 'http://localhost:4200', {
    mode: 'oidc',
    oidc: runtime,
    oidcIssuer: provider.issuer,
  })
  const server = await start(app)
  return { provider, db, ...server }
}
test('OIDC: inicio, callback, intercambio único y JWT interno', async () => {
  const env = await setup()
  try {
    const config = await fetch(env.base + '/api/auth/config')
    assert.deepEqual(await config.json(), { mode: 'oidc' })
    assert.equal(
      (
        await fetch(env.base + '/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: 'oidc@ejemplo.cl', password: 'x' }),
        })
      ).status,
      404,
    )
    const { url, browserCookie } = await begin(env.base)
    assert.equal(url.origin + url.pathname, env.provider.issuer + '/authorize')
    const params = url.searchParams
    assert.equal(params.get('response_type'), 'code')
    assert.equal(params.get('client_id'), clientId)
    assert.equal(params.get('redirect_uri'), redirectUri)
    assert.match(String(params.get('scope')), /openid/)
    assert.ok(params.get('state') && params.get('nonce'))
    assert.ok(params.get('code_challenge'))
    assert.equal(params.get('code_challenge_method'), 'S256')
    assert.ok(!url.href.includes(clientSecret))
    assert.equal(env.db.data.oidcAttempts.length, 1)
    assert.notEqual(env.db.data.oidcAttempts[0].state_hash, params.get('state'))
    const code = env.provider.issueCode({
      codeChallenge: params.get('code_challenge'),
      nonce: params.get('nonce'),
      redirectUri: params.get('redirect_uri'),
      sub: 'sub-123',
    })
    const cb = await callback(env.base, code, params.get('state'), browserCookie)
    assert.equal(cb.status, 302)
    assert.equal(cb.headers.get('location'), '/acceso/retorno')
    const rawCookie = namedCookie(cb, 'musunet_oidc')
    assert.match(rawCookie, /^musunet_oidc=[A-Za-z0-9_-]+;/)
    assert.match(rawCookie, /HttpOnly/)
    assert.match(rawCookie, /Secure/)
    assert.match(rawCookie, /SameSite=Lax/)
    assert.match(rawCookie, /Path=\/api\/auth\/oidc\/exchange/)
    assert.match(rawCookie, /Max-Age=120/)
    assert.match(namedCookie(cb, 'musunet_oidc_browser'), /Max-Age=0/)
    assert.ok(!String(cb.headers.get('location')).includes('accessToken'))
    const cookie = cookieOf(cb)
    const result = await exchange(env.base, cookie)
    assert.equal(result.status, 200)
    assert.deepEqual(Object.keys(result.body), ['accessToken'])
    assert.match(result.headers.get('set-cookie'), /Max-Age=0/)
    const verified = await jwtVerify(result.body.accessToken, secret, {
      issuer: auth.issuer,
      audience: auth.audience,
      algorithms: ['HS256'],
      maxTokenAge: '15m',
    })
    assert.equal(verified.payload.sub, '1')
    assert.deepEqual(verified.payload.roles.map((role) => role.id), ['7'])
    assert.ok(
      verified.payload.roles[0].privilegios.includes('POST /api/items/table'),
    )
    assert.equal(env.db.data.oidcExchanges.length, 1)
    assert.equal(env.db.data.oidcExchanges[0].usado, true)
    assert.ok(
      env.db.data.audit.some(
        (entry) =>
          entry.accion === 'auth.oidc.callback' && entry.resultado === 'ok',
      ),
    )
    assert.ok(
      env.db.data.audit.some(
        (entry) =>
          entry.accion === 'auth.oidc.exchange' && entry.resultado === 'ok',
      ),
    )
    const items = await fetch(
      env.base + '/api/items/table?pageIndex=0&pageSize=10',
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + result.body.accessToken,
          rol: '7',
          'content-type': 'application/json',
        },
        body: '{}',
      },
    )
    assert.equal(items.status, 200)
    assert.equal((await items.json()).totalRows, 1)

    const replay = await exchange(env.base, cookie)
    assert.equal(replay.status, 401)
    assert.equal(replay.body.msg, 'Acceso no válido')
    assert.equal(env.db.data.oidcExchanges.length, 1)
    const replayCallback = await callback(
      env.base,
      code,
      params.get('state'),
      browserCookie,
    )
    assert.equal(replayCallback.status, 302)
    assert.equal(replayCallback.headers.get('location'), '/acceso/retorno')
    assert.equal(namedCookie(replayCallback, 'musunet_oidc'), null)
  } finally {
    await env.provider.close()
    await env.close()
  }
})
test('OIDC: origen, contenido, cookie y expiración', async () => {
  const env = await setup()
  try {
    const { url, browserCookie } = await begin(env.base)
    const params = url.searchParams
    const code = env.provider.issueCode({
      codeChallenge: params.get('code_challenge'),
      nonce: params.get('nonce'),
      redirectUri: params.get('redirect_uri'),
      sub: 'sub-123',
    })
    const cb = await callback(env.base, code, params.get('state'), browserCookie)
    const cookie = cookieOf(cb)
    const wrongOrigin = await exchange(
      env.base,
      cookie,
      'http://malicioso.example',
    )
    assert.equal(wrongOrigin.status, 403)
    assert.equal(wrongOrigin.body.msg, 'Acceso denegado')
    const wrongType = await exchange(
      env.base,
      cookie,
      'http://localhost:4200',
      'text/plain',
    )
    assert.equal(wrongType.status, 403)
    const noCookie = await exchange(env.base, null)
    assert.equal(noCookie.status, 401)
    const stillValid = await exchange(env.base, cookie)
    assert.equal(stillValid.status, 200)
    assert.ok(stillValid.body.accessToken)

    const second = await begin(env.base)
    const secondParams = second.url.searchParams
    const secondCode = env.provider.issueCode({
      codeChallenge: secondParams.get('code_challenge'),
      nonce: secondParams.get('nonce'),
      redirectUri: secondParams.get('redirect_uri'),
      sub: 'sub-123',
    })
    const secondCb = await callback(
      env.base,
      secondCode,
      secondParams.get('state'),
      second.browserCookie,
    )
    const secondCookie = cookieOf(secondCb)
    env.db.data.oidcExchanges.at(-1).expira_en = new Date(Date.now() - 1000)
    const expiredExchange = await exchange(env.base, secondCookie)
    assert.equal(expiredExchange.status, 401)

    const third = await begin(env.base)
    env.db.data.oidcAttempts.at(-1).expira_en = new Date(Date.now() - 1000)
    const thirdParams = third.url.searchParams
    const thirdCode = env.provider.issueCode({
      codeChallenge: thirdParams.get('code_challenge'),
      nonce: thirdParams.get('nonce'),
      redirectUri: thirdParams.get('redirect_uri'),
      sub: 'sub-123',
    })
    const expiredAttempt = await callback(
      env.base,
      thirdCode,
      thirdParams.get('state'),
      third.browserCookie,
    )
    assert.equal(expiredAttempt.status, 302)
    assert.equal(namedCookie(expiredAttempt, 'musunet_oidc'), null)

    const fourth = await begin(env.base)
    const fourthParams = fourth.url.searchParams
    const fourthCode = env.provider.issueCode({
      codeChallenge: fourthParams.get('code_challenge'),
      nonce: fourthParams.get('nonce'),
      redirectUri: fourthParams.get('redirect_uri'),
      sub: 'sub-123',
    })
    const missingBrowser = await callback(
      env.base,
      fourthCode,
      fourthParams.get('state'),
    )
    assert.equal(missingBrowser.status, 302)
    assert.equal(namedCookie(missingBrowser, 'musunet_oidc'), null)
    const wrongBrowser = await callback(
      env.base,
      fourthCode,
      fourthParams.get('state'),
      'musunet_oidc_browser=otro-navegador',
    )
    assert.equal(wrongBrowser.status, 302)
    assert.equal(namedCookie(wrongBrowser, 'musunet_oidc'), null)
    const rightBrowser = await callback(
      env.base,
      fourthCode,
      fourthParams.get('state'),
      fourth.browserCookie,
    )
    assert.ok(namedCookie(rightBrowser, 'musunet_oidc'))
    assert.ok(
      env.db.data.audit.some(
        (entry) =>
          entry.accion === 'auth.oidc.callback' && entry.resultado === 'denied',
      ),
    )
  } finally {
    await env.provider.close()
    await env.close()
  }
})
test('OIDC: error de proveedor, identidad no asignada y token inválido no dan sesión', async () => {
  const env = await setup()
  try {
    const denied = await fetch(
      env.base + '/api/auth/oidc/callback?error=access_denied&state=abc',
      { redirect: 'manual' },
    )
    assert.equal(denied.status, 302)
    assert.equal(denied.headers.get('location'), '/acceso/retorno')
    assert.equal(namedCookie(denied, 'musunet_oidc'), null)
    assert.match(namedCookie(denied, 'musunet_oidc_browser'), /Max-Age=0/)

    const unknown = await begin(env.base)
    const unknownParams = unknown.url.searchParams
    const unknownCode = env.provider.issueCode({
      codeChallenge: unknownParams.get('code_challenge'),
      nonce: unknownParams.get('nonce'),
      redirectUri: unknownParams.get('redirect_uri'),
      sub: 'sub-ajeno',
    })
    const unknownCb = await callback(
      env.base,
      unknownCode,
      unknownParams.get('state'),
      unknown.browserCookie,
    )
    assert.equal(unknownCb.status, 302)
    assert.equal(unknownCb.headers.get('location'), '/acceso/retorno')
    assert.equal(namedCookie(unknownCb, 'musunet_oidc'), null)

    const badNonce = await begin(env.base)
    const badNonceParams = badNonce.url.searchParams
    const badNonceCode = env.provider.issueCode({
      codeChallenge: badNonceParams.get('code_challenge'),
      nonce: badNonceParams.get('nonce'),
      nonceOverride: 'otro-nonce',
      redirectUri: badNonceParams.get('redirect_uri'),
      sub: 'sub-123',
    })
    const badNonceCb = await callback(
      env.base,
      badNonceCode,
      badNonceParams.get('state'),
      badNonce.browserCookie,
    )
    assert.equal(badNonceCb.status, 302)
    assert.equal(namedCookie(badNonceCb, 'musunet_oidc'), null)

    const badAudience = await begin(env.base)
    const badAudienceParams = badAudience.url.searchParams
    const badAudienceCode = env.provider.issueCode({
      codeChallenge: badAudienceParams.get('code_challenge'),
      nonce: badAudienceParams.get('nonce'),
      redirectUri: badAudienceParams.get('redirect_uri'),
      audience: 'otra-api',
      sub: 'sub-123',
    })
    const badAudienceCb = await callback(
      env.base,
      badAudienceCode,
      badAudienceParams.get('state'),
      badAudience.browserCookie,
    )
    assert.equal(badAudienceCb.status, 302)
    assert.equal(namedCookie(badAudienceCb, 'musunet_oidc'), null)

    const badIssuer = await begin(env.base)
    const badIssuerParams = badIssuer.url.searchParams
    const badIssuerCode = env.provider.issueCode({
      codeChallenge: badIssuerParams.get('code_challenge'),
      nonce: badIssuerParams.get('nonce'),
      redirectUri: badIssuerParams.get('redirect_uri'),
      issuerOverride: 'https://otro-emisor.example',
      sub: 'sub-123',
    })
    const badIssuerCb = await callback(
      env.base,
      badIssuerCode,
      badIssuerParams.get('state'),
      badIssuer.browserCookie,
    )
    assert.equal(badIssuerCb.status, 302)
    assert.equal(namedCookie(badIssuerCb, 'musunet_oidc'), null)

    const badSignature = await begin(env.base)
    const badSignatureParams = badSignature.url.searchParams
    const badSignatureCode = env.provider.issueCode({
      codeChallenge: badSignatureParams.get('code_challenge'),
      nonce: badSignatureParams.get('nonce'),
      redirectUri: badSignatureParams.get('redirect_uri'),
      sub: 'sub-123',
      wrongSignature: true,
    })
    const badSignatureCb = await callback(
      env.base,
      badSignatureCode,
      badSignatureParams.get('state'),
      badSignature.browserCookie,
    )
    assert.equal(badSignatureCb.status, 302)
    assert.equal(namedCookie(badSignatureCb, 'musunet_oidc'), null)
    assert.equal(env.db.data.oidcExchanges.length, 0)
    assert.ok(
      env.db.data.audit.filter((entry) => entry.resultado === 'denied').length >= 4,
    )
    const config = await fetch(env.base + '/api/auth/config')
    assert.deepEqual(await config.json(), { mode: 'oidc' })
  } finally {
    await env.provider.close()
    await env.close()
  }
})
test('C4 OIDC asocia emisor y sujeto exactos sensibles a mayúsculas', async () => {
  const env = await setup()
  try {
    env.db.data.identities.push({
      id: 2,
      usuario_id: 1,
      emisor: env.provider.issuer,
      sujeto: 'Sub-Case',
      activo: true,
    })
    const wrongCase = await begin(env.base)
    const wrongParams = wrongCase.url.searchParams
    const wrongCode = env.provider.issueCode({
      codeChallenge: wrongParams.get('code_challenge'),
      nonce: wrongParams.get('nonce'),
      redirectUri: wrongParams.get('redirect_uri'),
      sub: 'sub-case',
    })
    const wrongCb = await callback(
      env.base,
      wrongCode,
      wrongParams.get('state'),
      wrongCase.browserCookie,
    )
    assert.equal(wrongCb.status, 302)
    assert.equal(namedCookie(wrongCb, 'musunet_oidc'), null)
    assert.equal(env.db.data.oidcExchanges.length, 0)
    const exactCase = await begin(env.base)
    const exactParams = exactCase.url.searchParams
    const exactCode = env.provider.issueCode({
      codeChallenge: exactParams.get('code_challenge'),
      nonce: exactParams.get('nonce'),
      redirectUri: exactParams.get('redirect_uri'),
      sub: 'Sub-Case',
    })
    const exactCb = await callback(
      env.base,
      exactCode,
      exactParams.get('state'),
      exactCase.browserCookie,
    )
    assert.equal(exactCb.status, 302)
    assert.ok(namedCookie(exactCb, 'musunet_oidc'))
    const exchanged = await exchange(env.base, cookieOf(exactCb))
    assert.equal(exchanged.status, 200)
    assert.ok(exchanged.body.accessToken)
  } finally {
    await env.provider.close()
    await env.close()
  }
})
