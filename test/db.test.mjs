import { test } from 'node:test'
import assert from 'node:assert/strict'
import sql from 'mssql'
import { DatabaseConnection } from '../src/util/db.ts'
const catalog = {
  'app.items': { nombre: { type: sql.NVarChar(120) }, id: { type: sql.Int } },
}
function mock() {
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
      return {
        output: { ok: 1, err: 0, msg: 'OK', log_id: 8 },
        recordsets: [[{ id: 3 }], [{ totalRows: 1 }]],
      }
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
    rollback: async () => trace.push('rollback'),
  }
  return {
    db: new DatabaseConnection(
      { request: () => req, transaction: () => tx },
      catalog,
    ),
    trace,
  }
}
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
