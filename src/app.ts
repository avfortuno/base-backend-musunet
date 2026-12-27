import express, { type ErrorRequestHandler } from 'express'
import helmet from 'helmet'
import cors from 'cors'
import { rateLimit } from 'express-rate-limit'
import { randomUUID } from 'node:crypto'
import { modules } from './routes/index.ts'
import { checkPrivilegios, verifyToken, type Auth } from './middleware/auth.ts'
import type { DatabaseConnection } from './util/db.ts'
import { resp } from './models/resp.ts'
export function appFactory(
  db: DatabaseConnection,
  auth: Auth,
  origin?: string,
) {
  const app = express()
  app.enable('case sensitive routing')
  app.use(helmet(), cors({ origin: origin || false }))
  app.get('/health', (_, res) => {
    res.json(resp(200, 'OK'))
  })
  app.use(
    rateLimit({
      limit: 180,
      windowMs: 60000,
      message: resp(429, 'Demasiadas solicitudes'),
    }),
  )
  const verify = verifyToken(auth)
  for (const [name, router] of Object.entries(modules)) {
    app.use(
      '/api/' + name,
      verify,
      checkPrivilegios,
      express.json({ limit: '64kb' }),
      router(db),
    )
  }
  app.use((_, res) => {
    res.status(404).json(resp(404, 'Ruta inexistente'))
  })
  const errors: ErrorRequestHandler = (error, req, res, next) => {
    if (res.headersSent) return next(error)
    const code = [400, 413, 415].includes(error.status) ? error.status : 500
    const ref = randomUUID()
    if (code === 500)
      console.error({
        ref,
        method: req.method,
        code: error.code,
        number: error.number,
      })
    res
      .status(code)
      .json(
        resp(
          code,
          code === 500 ? 'Error interno ' + ref : 'Solicitud inválida',
        ),
      )
  }
  app.use(errors)
  return app
}
