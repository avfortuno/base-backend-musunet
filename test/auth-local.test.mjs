import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { jwtVerify } from 'jose'
import { appFactory } from '../src/app.ts'
import { hashPassword } from '../src/auth/password.ts'
import { FakeDb } from './support/fake-db.mjs'
const auth = {
  issuer: 'musunet-test',
  audience: 'musunet-api',
  secret: randomBytes(32).toString('hex'),
}
const secret = new TextEncoder().encode(auth.secret)
const password = 'ClaveSegura123'
const passwordHash = await hashPassword(password)
function seed() {
  return {
    users: [
      {
        id: 1,
        email: 'persona@ejemplo.cl',
        nombre: 'Persona',
        password_hash: passwordHash,
        activo: true,
      },
      {
        id: 2,
        email: 'inactivo@ejemplo.cl',
        nombre: 'Inactivo',
        password_hash: passwordHash,
        activo: false,
      },
      {
        id: 3,
        email: 'sinrol@ejemplo.cl',
        nombre: 'Sin Rol',
        password_hash: passwordHash,
        activo: true,
      },
    ],
    roles: [
      {
        id: 7,
        nombre: 'operador',
        activo: true,
        esAdmin: false,
        privilegios: ['POST /api/items/table', 'POST /api/items/crear'],
      },
      {
        id: 8,
        nombre: 'lectura',
        activo: true,
        esAdmin: false,
        privilegios: ['POST /api/items/obtener'],
      },
      {
        id: 9,
        nombre: 'inactivo',
        activo: false,
        esAdmin: false,
        privilegios: ['POST /api/items/obtener'],
      },
    ],
    userRoles: [
      { usuario_id: 1, rol_id: 7 },
      { usuario_id: 1, rol_id: 8 },
      { usuario_id: 2, rol_id: 7 },
      { usuario_id: 3, rol_id: 9 },
    ],
    items: [
      { id: 1, nombre: 'Árbol' },
      { id: 2, nombre: 'Cardo' },
      { id: 3, nombre: 'Roble' },
    ],
    nextId: { users: 4, roles: 10, identities: 1, items: 4 },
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
async function login(base, email, pass) {
  const response = await fetch(base + '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: pass }),
  })
  return {
    status: response.status,
    headers: response.headers,
    body: await response.json(),
  }
}
test('config local, sin caché y rechazo de endpoints OIDC inactivos', async () => {
  const db = new FakeDb(seed())
  const app = appFactory(db, auth, 'http://localhost:4200')
  const server = await start(app)
  try {
    const response = await fetch(server.base + '/api/auth/config')
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.equal(response.headers.get('pragma'), 'no-cache')
    assert.deepEqual(await response.json(), { mode: 'local' })
    assert.equal(
      (await fetch(server.base + '/api/auth/oidc/start')).status,
      404,
    )
    assert.equal(
      (
        await fetch(server.base + '/api/auth/oidc/exchange', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: 'http://localhost:4200',
          },
          body: '{}',
        })
      ).status,
      404,
    )
  } finally {
    await server.close()
  }
})
test('login local devuelve JWT interno con roles múltiples y audita', async () => {
  const db = new FakeDb(seed())
  const app = appFactory(db, auth, 'http://localhost:4200')
  const server = await start(app)
  try {
    const result = await login(
      server.base,
      ' Persona@Ejemplo.CL ',
      password,
    )
    assert.equal(result.status, 200)
    assert.equal(result.headers.get('cache-control'), 'no-store')
    assert.deepEqual(Object.keys(result.body), ['accessToken'])
    const verified = await jwtVerify(result.body.accessToken, secret, {
      issuer: auth.issuer,
      audience: auth.audience,
      algorithms: ['HS256'],
      maxTokenAge: '15m',
    })
    const payload = verified.payload
    assert.equal(payload.sub, '1')
    assert.ok(Array.isArray(payload.roles))
    assert.equal(payload.roles.length, 2)
    assert.deepEqual(
      payload.roles.map((role) => role.id),
      ['7', '8'],
    )
    assert.ok(payload.roles[0].privilegios.includes('POST /api/items/table'))
    assert.ok(payload.roles[1].privilegios.includes('POST /api/items/obtener'))
    assert.ok(typeof payload.iat === 'number' && typeof payload.exp === 'number')
    assert.ok(payload.exp - payload.iat <= 900)
    const audit = db.data.audit.at(-1)
    assert.equal(audit.accion, 'auth.login')
    assert.equal(audit.resultado, 'ok')
    assert.equal(audit.actor_id, 1)
    const items = await fetch(
      server.base +
        '/api/items/table?sortColumn=id&sortDirection=asc&pageIndex=0&pageSize=2',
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
    const page = await items.json()
    assert.equal(items.status, 200)
    assert.equal(page.totalRows, 3)
    assert.equal(page.data.length, 2)
    const forbidden = await fetch(server.base + '/api/items/table', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + result.body.accessToken,
        rol: '8',
        'content-type': 'application/json',
      },
      body: '{}',
    })
    assert.equal(forbidden.status, 403)
  } finally {
    await server.close()
  }
})
test('login genérico rechaza clave, cuenta inactiva y usuario sin rol', async () => {
  const db = new FakeDb(seed())
  const app = appFactory(db, auth, 'http://localhost:4200')
  const server = await start(app)
  try {
    const cases = [
      ['persona@ejemplo.cl', 'ClaveIncorrecta1'],
      ['desconocido@ejemplo.cl', password],
      ['inactivo@ejemplo.cl', password],
      ['sinrol@ejemplo.cl', password],
    ]
    const responses = []
    for (const [email, pass] of cases)
      responses.push(await login(server.base, email, pass))
    for (const response of responses) {
      assert.equal(response.status, 401)
      assert.equal(response.body.msg, 'Credenciales inválidas')
    }
    assert.deepEqual(responses[0].body, responses[1].body)
    assert.equal(db.data.audit.length, 4)
    assert.ok(db.data.audit.every((entry) => entry.resultado === 'denied'))
    const serialized = JSON.stringify(db.data.audit)
    assert.ok(!serialized.includes(password))
    assert.ok(!serialized.includes(passwordHash))
    assert.ok(!serialized.includes('persona@ejemplo.cl'))
    const invalid = await login(server.base, 'no-es-correo', password)
    assert.equal(invalid.status, 400)
    assert.equal(invalid.body.status, 400)
  } finally {
    await server.close()
  }
})
test('límite de intentos fallidos responde 429', async () => {
  const db = new FakeDb(seed())
  const app = appFactory(db, auth, 'http://localhost:4200', {
    loginLimit: 2,
  })
  const server = await start(app)
  try {
    assert.equal(
      (await login(server.base, 'persona@ejemplo.cl', 'OtraClave123')).status,
      401,
    )
    assert.equal(
      (await login(server.base, 'persona@ejemplo.cl', 'OtraClave123')).status,
      401,
    )
    const limited = await login(
      server.base,
      'persona@ejemplo.cl',
      'OtraClave123',
    )
    assert.equal(limited.status, 429)
    assert.equal(limited.body.msg, 'Demasiados intentos')
  } finally {
    await server.close()
  }
})
test('fallo de auditoría impide emitir sesión sin filtrar secretos', async () => {
  const db = new FakeDb(seed(), {
    fail: { 'app.auditoria_registrar': Error('auditoria caida') },
  })
  const app = appFactory(db, auth, 'http://localhost:4200')
  const server = await start(app)
  try {
    const result = await login(server.base, 'persona@ejemplo.cl', password)
    assert.equal(result.status, 500)
    assert.match(result.body.msg, /^Error interno /)
    assert.equal(result.body.data, null)
    assert.ok(!JSON.stringify(result.body).includes(password))
    assert.ok(!JSON.stringify(result.body).includes('auditoria caida'))
    assert.equal(db.data.audit.length, 0)
  } finally {
    await server.close()
  }
})
