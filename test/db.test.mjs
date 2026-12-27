import { test } from 'node:test'
import assert from 'node:assert/strict'
import sql from 'mssql'
import { DatabaseConnection } from '../src/util/db.ts'
const catalog = {
  'app.items': { nombre: { type: sql.NVarChar(120) }, id: { type: sql.Int } },
}
function mock(options = {}) {
  const trace = []
  const req = {
    input(k, t, v) {
      trace.push([k, v])
      return this
    },
    output(k, t) {
      trace.push(k)
      return this
    },
    async execute(sp) {
      trace.push(sp)
      if (options.executeError) throw options.executeError
      return (
        options.result ?? {
          output: { ok: 1, err: 0, msg: 'OK', log_id: 8 },
          recordsets: [[{ id: 3 }], [{ totalRows: 1 }]],
        }
      )
    },
    async bulk(t) {
      trace.push(t)
      return { rowsAffected: t.rows.length }
    },
    async query(q) {
      trace.push(q)
      return { rowsAffected: [1] }
    },
  }
  const tx = {
    request: () => req,
    begin: async () => trace.push('begin'),
    commit: async () => trace.push('commit'),
    rollback: async () => {
      trace.push('rollback')
      if (options.rollbackError) throw options.rollbackError
    },
  }
  return {
    db: new DatabaseConnection(
      { request: () => req, transaction: () => tx },
      catalog,
    ),
    trace,
  }
}
const count = (trace, event) => trace.filter((x) => x === event).length
const functionalRejection = () => ({
  output: { ok: 0, err: 1, msg: 'Cambio rechazado' },
  recordset: [],
  rowsAffected: [0],
  returnValue: 0,
  recordsets: [],
})
test('SP lector, salidas de negocio y log', async () => {
  const { db } = mock()
  assert.deepEqual((await db.executeReaderSP('app.leer')).data, [{ id: 3 }])
  assert.deepEqual(
    (await db.executeNonReaderSP('app.guardar')).result.outBinds,
    [1, 0, 'OK'],
  )
  assert.deepEqual((await db.executeLogInsertSP('app.log')).result.outBinds, [
    1,
    0,
    'OK',
    8,
  ])
})
test('insert y delete parametrizados', async () => {
  const { db, trace } = mock()
  await db.executeInsert('app.items', { nombre: "O'Hara" })
  assert.deepEqual(trace[0], ['v0', "O'Hara"])
  assert.equal(trace[1], 'INSERT INTO [app].[items] ([nombre]) VALUES (@v0)')
  await db.executeDeleteRecords('app.items', 'id', 3)
  assert.equal(trace.at(-1), 'DELETE FROM [app].[items] WHERE [id]=@v')
  await assert.rejects(db.executeDeleteRecords('app.items', 'id'))
  await assert.rejects(db.executeDeleteAllRecords('app.items'))
  await assert.rejects(db.executeInsert('app.otra', { id: 1 }))
  await assert.rejects(db.executeInsert('app.items', { otra: 1 }))
  await db.executeDeleteAllRecords('app.items', 'app.items')
  assert.equal(trace.at(-1), 'DELETE FROM [app].[items]')
})
test('bulk tipado con esquema', async () => {
  const { db, trace } = mock()
  await db.executeBulkInsert('app.items', ['nombre'], [['Uno'], ['Dos']])
  assert.equal(trace[0].schema, 'app')
  assert.equal(trace[0].rows.length, 2)
  await assert.rejects(db.executeBulkInsert('app.items', ['nombre'], [[]]))
})
test('commit y rollback', async () => {
  const { db, trace } = mock()
  await db.transaction((tx) =>
    tx.executeInsert('app.items', { nombre: 'test' }),
  )
  assert.equal(trace.at(-1), 'commit')
  await assert.rejects(
    db.transaction(async () => {
      throw Error('cancelar')
    }),
  )
  assert.equal(trace.at(-1), 'rollback')
})
test('parámetros tipados frente a valores implícitos inválidos', async () => {
  const valid = mock()
  await valid.db.executeReaderSP('app.leer', {
    nota: { type: sql.NVarChar(250), val: null },
    monto: { type: sql.Decimal(18, 2), val: 1250.5 },
  })
  assert.deepEqual(valid.trace[0], ['nota', null])
  assert.deepEqual(valid.trace[1], ['monto', 1250.5])
  assert.equal(valid.trace[2], 'app.leer')
  const invalid = [
    [{ nota: null }, /Indica el tipo SQL del parámetro nulo/],
    [{ monto: 1250.5 }, /Indica el tipo SQL numérico/],
    [{ cantidad: 2147483648 }, /Indica el tipo SQL numérico/],
    [{ cantidad: -2147483649 }, /Indica el tipo SQL numérico/],
  ]
  for (const [params, message] of invalid) {
    const { db, trace } = mock()
    await assert.rejects(db.executeReaderSP('app.leer', params), message)
    assert.deepEqual(trace, [])
  }
})
test('lote vacío y claves duplicadas no envían bulk', async () => {
  const empty = mock()
  const result = await empty.db.executeBulkInsert('app.items', ['nombre'], [])
  assert.equal(result.status, 200)
  assert.deepEqual(result.data, { rowsAffected: 0 })
  assert.deepEqual(empty.trace, [])
  const duplicate = mock()
  await assert.rejects(
    duplicate.db.executeBulkInsert(
      'app.items',
      ['nombre', 'nombre'],
      [['Uno', 'Dos']],
    ),
    /Columnas inválidas/,
  )
  assert.deepEqual(duplicate.trace, [])
})
test('rechazo funcional devuelto confirma la transacción', async () => {
  const expected = functionalRejection()
  const { db, trace } = mock({ result: expected })
  const response = await db.transaction(async (tx) => {
    await tx.executeInsert('app.items', { nombre: 'Temporal' })
    return tx.executeNonReaderSP('app.items_renombrar', {
      id: 1,
      nombre: 'Revisado',
    })
  })
  assert.equal(response.status, 422)
  assert.equal(response.ok, 0)
  assert.equal(response.err, 1)
  assert.equal(response.msg, 'Cambio rechazado')
  assert.deepEqual(response.result.outBinds, [0, 1, 'Cambio rechazado'])
  assert.deepEqual(response.result.output, expected.output)
  assert.equal(count(trace, 'commit'), 1)
  assert.equal(count(trace, 'rollback'), 0)
})
test('rechazo funcional lanzado revierte y preserva la respuesta', async () => {
  const { db, trace } = mock({ result: functionalRejection() })
  let rejected
  const error = await db
    .transaction(async (tx) => {
      await tx.executeInsert('app.items', { nombre: 'Temporal' })
      const response = await tx.executeNonReaderSP('app.items_renombrar', {
        id: 1,
        nombre: 'Revisado',
      })
      if (response.status === 422) {
        rejected = response
        throw response
      }
      return response
    })
    .then(
      () => assert.fail('La transacción debió rechazar el resultado 422'),
      (e) => e,
    )
  assert.equal(error, rejected)
  assert.equal(error.status, 422)
  assert.equal(error.msg, 'Cambio rechazado')
  assert.deepEqual(error.result.outBinds, [0, 1, 'Cambio rechazado'])
  assert.equal(count(trace, 'commit'), 0)
  assert.equal(count(trace, 'rollback'), 1)
})
test('fallo técnico se propaga y revierte', async () => {
  const technical = Error('Conexión perdida')
  const { db, trace } = mock({ executeError: technical })
  const error = await db
    .transaction(async (tx) => {
      await tx.executeInsert('app.items', { nombre: 'Temporal' })
      await tx.executeNonReaderSP('app.items_renombrar', {
        id: 1,
        nombre: 'Revisado',
      })
    })
    .then(
      () => assert.fail('La transacción debió rechazar el fallo técnico'),
      (e) => e,
    )
  assert.equal(error, technical)
  assert.equal(count(trace, 'commit'), 0)
  assert.equal(count(trace, 'rollback'), 1)
})
test('rollback fallido conserva ambas causas', async () => {
  const original = Error('Fallo original')
  const rollback = Error('Rollback fallido')
  const { db, trace } = mock({ rollbackError: rollback })
  const error = await db
    .transaction(async () => {
      throw original
    })
    .then(
      () => assert.fail('La transacción debió rechazar con AggregateError'),
      (e) => e,
    )
  assert.ok(error instanceof AggregateError)
  assert.equal(error.errors.length, 2)
  assert.equal(error.errors[0], original)
  assert.equal(error.errors[1], rollback)
  assert.equal(count(trace, 'commit'), 0)
  assert.equal(count(trace, 'rollback'), 1)
})
