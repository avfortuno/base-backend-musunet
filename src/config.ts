import { z } from 'zod'
const port = z.coerce.number().int().min(1).max(65535)
const required = z.string().min(1)
export const config = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('production'),
    PORT: port.default(3000),
    DB_HOST: required,
    DB_PORT: port.default(1433),
    DB_NAME: required,
    DB_USER: required,
    DB_PASSWORD: required,
    DB_TRUST_CERT: z.enum(['true', 'false']).default('false'),
    JWT_SECRET: z.string().min(32),
    JWT_ISSUER: required,
    JWT_AUDIENCE: required,
    CORS_ORIGIN: z.url().optional(),
  })
  .parse(process.env)
if (config.NODE_ENV === 'production' && config.DB_TRUST_CERT === 'true')
  throw Error('Se requiere certificado válido')
export const connection = {
  server: config.DB_HOST,
  port: config.DB_PORT,
  database: config.DB_NAME,
  user: config.DB_USER,
  password: config.DB_PASSWORD,
  options: {
    encrypt: true,
    trustServerCertificate: config.DB_TRUST_CERT === 'true',
  },
  pool: { min: 0, max: 10, idleTimeoutMillis: 30000 },
  requestTimeout: 15000,
}
export const auth = {
  secret: config.JWT_SECRET,
  issuer: config.JWT_ISSUER,
  audience: config.JWT_AUDIENCE,
}
