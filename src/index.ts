import sql from 'mssql'
import { appFactory } from './app.ts'
import { auth, config, connection } from './config.ts'
import { DatabaseConnection } from './util/db.ts'
const pool = new sql.ConnectionPool(connection)
pool.on('error', (e) => console.error('SQL Server', e.code))
const db = new DatabaseConnection(pool, {
  'app.items': { id: { type: sql.Int }, nombre: { type: sql.NVarChar(120) } },
})
await db.init()
const app = appFactory(db, auth, config.CORS_ORIGIN)
const server = app.listen(config.PORT, () =>
  console.log('MUSUNET API', config.PORT),
)
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, () => server.close(() => void db.close()))
