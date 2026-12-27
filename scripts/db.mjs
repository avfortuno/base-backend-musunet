import sql from 'mssql'
import { readFileSync, readdirSync } from 'node:fs'
import { connection } from '../src/config.ts'
import { migrate } from './lib/migrator.mjs'
const pool = await new sql.ConnectionPool(connection).connect()
try {
  await pool.request().batch(`IF SCHEMA_ID(N'app') IS NULL EXEC(N'CREATE SCHEMA app AUTHORIZATION dbo');
IF OBJECT_ID(N'app.migraciones',N'U') IS NULL
CREATE TABLE app.migraciones (
 nombre nvarchar(200) NOT NULL PRIMARY KEY,
 checksum char(64) NOT NULL,
 aplicado_en datetime2 NOT NULL DEFAULT SYSUTCDATETIME()
);`)
  const appliedRows = await pool
    .request()
    .query('SELECT nombre, checksum FROM app.migraciones')
  const applied = new Map(
    appliedRows.recordset.map((row) => [
      String(row.nombre),
      String(row.checksum).trim(),
    ]),
  )
  const files = readdirSync('sql')
    .filter((file) => file.endsWith('.sql'))
    .sort()
  const results = await migrate({
    files,
    read: (file) => readFileSync('sql/' + file, 'utf8'),
    applied,
    apply: async (file, content, sum) => {
      const transaction = pool.transaction()
      await transaction.begin()
      try {
        const lock = await transaction.request().query(
          "DECLARE @r int; EXEC @r=sp_getapplock @Resource=N'musunet.migraciones',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=15000; SELECT @r AS result;",
        )
        if (Number(lock.recordset?.[0]?.result ?? -1) < 0)
          throw Error('No se pudo bloquear migraciones')
        const existing = await transaction
          .request()
          .input('nombre', sql.NVarChar(200), file)
          .query(
            'SELECT checksum FROM app.migraciones WITH (UPDLOCK,HOLDLOCK) WHERE nombre=@nombre',
          )
        if (existing.recordset?.length) {
          if (String(existing.recordset[0].checksum).trim() !== sum)
            throw Error('Migración modificada: ' + file)
          await transaction.commit()
          return
        }
        for (const batch of content.split(/^\s*GO\s*$/gim)) {
          if (batch.trim()) await transaction.request().batch(batch)
        }
        await transaction
          .request()
          .input('nombre', sql.NVarChar(200), file)
          .input('checksum', sql.Char(64), sum)
          .query(
            'INSERT INTO app.migraciones(nombre,checksum) VALUES (@nombre,@checksum)',
          )
        await transaction.commit()
      } catch (error) {
        try {
          await transaction.rollback()
        } catch {}
        throw error
      }
    },
  })
  for (const result of results)
    console.log(
      (result.action === 'applied' ? 'APLICADA ' : 'OMITIDA ') + result.file,
    )
} finally {
  await pool.close()
}
