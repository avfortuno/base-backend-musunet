import { SignJWT } from 'jose'
import { modules } from '../src/routes/index.ts'
if (process.env.NODE_ENV !== 'development') throw Error('Solo desarrollo')
const { JWT_SECRET, JWT_ISSUER, JWT_AUDIENCE } = process.env
if (!JWT_SECRET || JWT_SECRET.length < 32 || !JWT_ISSUER || !JWT_AUDIENCE)
  throw Error('Configura JWT')
const privilegios = Object.keys(modules).flatMap((name) =>
  [
    'POST table',
    'POST crear',
    'POST obtener',
    'PUT actualizar',
    'DELETE eliminar',
  ].map((s) => s.replace(' ', ' /api/' + name + '/')),
)
console.log(
  await new SignJWT({ roles: [{ id: '1', privilegios }] })
    .setSubject('local')
    .setIssuer(JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('15m')
    .sign(new TextEncoder().encode(JWT_SECRET)),
)
