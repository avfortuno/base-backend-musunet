import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import sql from 'mssql'
import { DatabaseConnection } from '../src/util/db.ts'
test(
  'SQL Server real con rollback',
  { skip: process.env.SQL_TEST !== '1' },
  async () => {
    const { connection, config } = await import('../src/config.ts')
    assert.equal(config.NODE_ENV, 'test')
    const pool = await new sql.ConnectionPool(connection).connect()
    try {
      const tx = pool.transaction()
      await tx.begin()
      try {
        const session = new DatabaseConnection(
          pool,
          {
            'app.items': {
              nombre: { type: sql.NVarChar(120) },
              id: { type: sql.Int },
            },
          },
          tx,
        )
        const db = session.readSets.bind(session)
        const tag = randomUUID()
        const [[row]] = await db('app.items_crear', { nombre: 'Árbol ' + tag })
        const page = {
          filter: 'arbol ' + tag,
          pageIndex: 0,
          pageSize: 1,
          sortColumn: 'id',
          sortDirection: 'asc',
        }
        const [rows, [summary]] = await db('app.items_listar', page)
        assert.equal(rows[0].id, row.id)
        assert.equal(summary.totalRows, 1)
        assert.deepEqual(
          await db('app.items_listar', { ...page, pageIndex: 1 }),
          [[], [{ totalRows: 1 }]],
        )
        const logged = await session.executeLogInsertSP('app.log_insertar', {
          detalle: tag,
        })
        assert.ok(logged.result.output.log_id > 0)
        const changed = await session.executeNonReaderSP(
          'app.items_renombrar',
          { id: row.id, nombre: 'Temporal' },
        )
        assert.deepEqual(changed.result.outBinds, [1, 0, 'OK'])
        await session.executeInsert('app.items', { nombre: tag })
        await session.executeBulkInsert('app.items', ['nombre'], [[tag], [tag]])
        const deleted = await session.executeDeleteRecords(
          'app.items',
          'nombre',
          tag,
        )
        assert.equal(deleted.data.rowsAffected, 3)
        await db('app.items_actualizar', { id: row.id, nombre: 'B' })
        assert.equal(
          (await db('app.items_obtener', { id: row.id }))[0][0].nombre,
          'B',
        )
        await db('app.items_eliminar', { id: row.id })
        assert.equal(
          (await db('app.items_obtener', { id: row.id }))[0].length,
          0,
        )
      } finally {
        await tx.rollback()
      }
    } finally {
      await pool.close()
    }
  },
)
