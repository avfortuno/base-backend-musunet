import { jwtVerify } from 'jose'
import { z } from 'zod'
import type { RequestHandler } from 'express'
import { resp } from '../models/resp.ts'
export type Auth = { secret: string; issuer: string; audience: string }
const claims = z.object({
  sub: z.string().min(1),
  exp: z.number(),
  roles: z.array(
    z.object({
      id: z.string().regex(/^[1-9]\d*$/),
      privilegios: z.array(z.string()),
    }),
  ),
})
export function verifyToken(auth: Auth): RequestHandler {
  if (Buffer.byteLength(auth.secret) < 32)
    throw Error('JWT_SECRET requiere 32 bytes o más')
  const key = new TextEncoder().encode(auth.secret)
  return async (req, res, next) => {
    try {
      const token = req.get('authorization')?.match(/^Bearer ([^ ]+)$/i)?.[1]
      if (!token) throw Error()
      const { payload } = await jwtVerify(token, key, {
        algorithms: ['HS256'],
        issuer: auth.issuer,
        audience: auth.audience,
        maxTokenAge: '15m',
      })
      res.locals.usuario = claims.parse(payload)
    } catch {
      res.status(401).json(resp(401, 'Credenciales inválidas o vencidas'))
      return
    }
    next()
  }
}
export const checkPrivilegios: RequestHandler = (req, res, next) => {
  const usuario: z.infer<typeof claims> = res.locals.usuario
  const rol = usuario.roles.find((r) => r.id === req.get('rol'))
  if (!rol?.privilegios.includes(req.method + ' ' + req.baseUrl + req.path)) {
    res.status(403).json(resp(403, 'Acceso denegado'))
    return
  }
  res.locals.rol = rol.id
  next()
}
