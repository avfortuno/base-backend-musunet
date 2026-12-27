import { z } from 'zod'
const port = z.coerce.number().int().min(1).max(65535)
const required = z.string().min(1)
const optionalText = z.preprocess(
  (value) =>
    typeof value === 'string' && value.trim() === '' ? undefined : value,
  z.string().trim().min(1).optional(),
)
export const configSchema = z.object({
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
  AUTH_MODE: z.enum(['local', 'oidc']).default('local'),
  OIDC_ISSUER: optionalText,
  OIDC_CLIENT_ID: optionalText,
  OIDC_CLIENT_SECRET: optionalText,
  OIDC_REDIRECT_URI: optionalText,
  OIDC_SCOPE: z.string().trim().min(1).default('openid email profile'),
})
export type AppConfig = z.infer<typeof configSchema>
function validateUrls(config: AppConfig) {
  if (config.NODE_ENV === 'production' && config.DB_TRUST_CERT === 'true')
    throw Error('Se requiere certificado válido')
  if (config.AUTH_MODE !== 'oidc') return
  const fields: (keyof AppConfig)[] = [
    'OIDC_ISSUER',
    'OIDC_CLIENT_ID',
    'OIDC_CLIENT_SECRET',
    'OIDC_REDIRECT_URI',
  ]
  for (const field of fields)
    if (!config[field]) throw Error('Configuración OIDC incompleta: ' + field)
  for (const field of ['OIDC_ISSUER', 'OIDC_REDIRECT_URI'] as const) {
    let url: URL
    try {
      url = new URL(String(config[field]))
    } catch {
      throw Error('URL OIDC inválida: ' + field)
    }
    if (config.NODE_ENV === 'production' && url.protocol !== 'https:')
      throw Error('OIDC requiere HTTPS en producción')
  }
}
export function parseConfig(env: Record<string, string | undefined> = process.env) {
  const config = configSchema.parse(env)
  validateUrls(config)
  return config
}
export const config = parseConfig()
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
