import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { SignJWT } from 'jose'
import { appFactory } from '../src/app.ts'
import { TableController } from '../src/controllers/table.ts'
import { modules } from '../src/routes/index.ts'
const auth = {
  issuer: 'test',
  audience: 'api',
  secret: randomBytes(32).toString('hex'),
}
const calls = []
const app = appFactory(
  {
    readSets: async (sp, p) => {
      calls.push([sp, p])
      if (sp.endsWith('_listar'))
        return [
          p.pageIndex ? [] : [{ id: 1, nombre: 'Árbol' }],
          [{ totalRows: 1 }],
        ]
      return [p.id === 99 ? [] : [{ id: 1, ...p }]]
    },
  },
  auth,
)
const server = app.listen(0, '127.0.0.1')
await once(server, 'listening')
after(() => server.close())
const sign = (expiry = '15m') =>
  new SignJWT({
    roles: [
      {
        id: '1',
        privilegios: Object.keys(modules).flatMap((n) =>
          [
            'POST table',
            'POST crear',
            'POST obtener',
            'PUT actualizar',
            'DELETE eliminar',
          ].map((s) => s.replace(' ', ' /api/' + n + '/')),
        ),
      },
      { id: '2', privilegios: [] },
    ],
  })
    .setIssuer(auth.issuer)
    .setAudience(auth.audience)
    .setSubject('tester')
    .setIssuedAt()
    .setExpirationTime(expiry)
    .setProtectedHeader({ alg: 'HS256' })
    .sign(new TextEncoder().encode(auth.secret))
const token = await sign()
async function call(path, body = {}, rol = '1', jwt = token, method = 'POST') {
  const r = await fetch(
    'http://127.0.0.1:' + server.address().port + '/api/' + path,
    {
      method,
      headers: {
        rol,
        authorization: 'Bearer ' + jwt,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    },
  )
  const data = await r.json()
  assert.equal(data.status, r.status)
  return data
}
test('JWT ausente, alterado o vencido', async () => {
  for (const t of ['', token + 'x', await sign('-1m')])
    assert.equal((await call('items/table', {}, '1', t)).status, 401)
})
test('rol sin permiso o desconocido', async () => {
  for (const r of ['2', '3'])
    assert.equal((await call('items/table', {}, r)).status, 403)
})
test('valida antes de ejecutar', async () => {
  const n = calls.length
  for (const q of [
    'pageSize=101',
    'pageIndex=-1',
    'sortColumn=otro',
    'sortDirection=x',
    'pageSize=0',
  ])
    assert.equal((await call('items/table?' + q)).status, 400)
  assert.equal((await call('items/crear', { nombre: ' ' })).status, 400)
  assert.equal((await call('items/crear', { nombre: 'A', id: 2 })).status, 400)
  assert.equal(calls.length, n)
})
for (const name of Object.keys(modules)) {
  test(name + ' llama al SP correcto y conserva total sin filas', async () => {
    const r = await call(
      name +
        '/table?pageIndex=2&pageSize=5&filter=arbol&sortColumn=nombre&sortDirection=desc',
    )
    assert.deepEqual(calls.at(-1), [
      'app.' + name + '_listar',
      {
        pageIndex: 2,
        pageSize: 5,
        filter: 'arbol',
        sortColumn: 'nombre',
        sortDirection: 'desc',
      },
    ])
    assert.deepEqual(r.data, [])
    assert.equal(r.totalRows, 1)
  })
}
test('CRUD y 404', async () => {
  assert.equal((await call('items/crear', { nombre: ' A ' })).status, 201)
  assert.deepEqual(calls.at(-1), ['app.items_crear', { nombre: 'A' }])
  assert.equal((await call('items/obtener', { id: 99 })).status, 404)
  assert.equal(
    (await call('items/actualizar', { id: 1, nombre: 'B' }, '1', token, 'PUT'))
      .data.nombre,
    'B',
  )
  assert.equal(
    (await call('items/eliminar', { id: 1 }, '1', token, 'DELETE')).status,
    200,
  )
})
test('SP clásico con filtro compuesto, tildes, orden y paginación', async () => {
  class Demo extends TableController {}
  const c = new Demo(
    'app.demo',
    {
      readSets: async (sp, p) => {
        assert.deepEqual(p, { cliente: 5 })
        return [
          [
            { id: 1, nombre: 'Árbol verde' },
            { id: 2, nombre: 'Árbol rojo' },
            { id: 3, nombre: 'verde árbol' },
          ],
        ]
      },
    },
    'memory',
  )
  const r = await c.readTable(
    {
      filter: 'ARBOL verde',
      sortColumn: 'id',
      sortDirection: 'desc',
      pageIndex: 1,
      pageSize: 1,
    },
    { cliente: 5 },
  )
  assert.equal(r.totalRows, 2)
  assert.equal(r.data[0].id, 1)
})
