import sql from 'mssql'
import { appFactory } from './app.ts'
import { auth, config, connection } from './config.ts'
import { createOidcRuntime, type OidcRuntime } from './auth/oidc.ts'
import { DatabaseConnection } from './util/db.ts'
const pool = new sql.ConnectionPool(connection)
pool.on('error', (e) => console.error('SQL Server', e.code))
const db = new DatabaseConnection(pool, {
  'app.items': { id: { type: sql.Int }, nombre: { type: sql.NVarChar(120) } },
})
let oidc: OidcRuntime | undefined
if (config.AUTH_MODE === 'oidc') {
  const issuer = new URL(config.OIDC_ISSUER!)
  oidc = await createOidcRuntime({
    issuer: config.OIDC_ISSUER!,
    clientId: config.OIDC_CLIENT_ID!,
    clientSecret: config.OIDC_CLIENT_SECRET!,
    redirectUri: config.OIDC_REDIRECT_URI!,
    scope: config.OIDC_SCOPE,
    allowInsecure:
      config.NODE_ENV !== 'production' && issuer.protocol === 'http:',
  })
}
await db.init()
const app = appFactory(db, auth, config.CORS_ORIGIN, {
  mode: config.AUTH_MODE,
  oidc,
  oidcIssuer: config.OIDC_ISSUER,
})
const server = app.listen(config.PORT, () =>
  console.log('MUSUNET API', config.PORT),
)
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, () => server.close(() => void db.close()))
