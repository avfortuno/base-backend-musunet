import type { RequestHandler } from 'express'
import type { ZodType } from 'zod'
import { resp, type Resp } from '../models/resp.ts'
type Actor = { userId: string; roleId: string }
export function action<T>(
  schema: ZodType<T>,
  run: (input: T, actor: Actor) => Promise<Resp>,
  source: 'body' | 'query' = 'body',
): RequestHandler {
  return async (req, res) => {
    const parsed = schema.safeParse(req[source])
    if (!parsed.success) {
      res.status(400).json(
        resp(
          400,
          'Datos inválidos',
          parsed.error.issues.map((i) => ({
            campo: i.path.join('.'),
            codigo: i.code,
          })),
        ),
      )
      return
    }
    const result = await run(parsed.data, {
      userId: res.locals.usuario.sub,
      roleId: res.locals.rol,
    })
    res.status(result.status).json(result)
  }
}
