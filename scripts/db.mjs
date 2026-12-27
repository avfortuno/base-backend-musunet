import sql from 'mssql'
import { readFileSync, readdirSync } from 'node:fs'
import { connection } from '../src/config.ts'
const pool = await new sql.ConnectionPool(connection).connect()
try {
  for (const file of readdirSync('sql')
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    const transaction = pool.transaction()
    await transaction.begin()
    try {
      for (const batch of readFileSync('sql/' + file, 'utf8').split(
        /^\s*GO\s*$/gim,
      )) {
        if (batch.trim()) await transaction.request().batch(batch)
      }
      await transaction.commit()
      console.log(file)
    } catch (e) {
      await transaction.rollback()
      throw e
    }
  }
} finally {
  await pool.close()
}
