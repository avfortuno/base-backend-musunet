import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { resp } from '../models/resp.ts'
import { email } from '../validators/common.ts'
import type { Auth } from '../middleware/auth.ts'
import type { DatabaseConnection } from '../util/db.ts'
import { recordAudit } from '../services/audit.ts'
import { dummyPasswordHash, verifyPassword } from './password.ts'
import { signAccessToken } from './tokens.ts'
import {
  findExternalAccount,
  findLocalUser,
  findUserRoles,
} from './roles.ts'
import type { OidcRuntime } from './oidc.ts'
export type AuthMode = 'local' | 'oidc'
export type AuthRouterOptions = {
  mode: AuthMode
  oidc?: OidcRuntime
  corsOrigin?: string
  loginLimit?: number
}
export const OIDC_COOKIE = 'musunet_oidc'
export const OIDC_COOKIE_PATH = '/api/auth/oidc/exchange'
export const OIDC_BROWSER_COOKIE = 'musunet_oidc_browser'
export const OIDC_BROWSER_COOKIE_PATH = '/api/auth/oidc/callback'
export const OIDC_RETURN_PATH = '/acceso/retorno'
export const OIDC_ATTEMPT_TTL_MS = 10 * 60 * 1000
export const OIDC_ATTEMPT_TTL_SECONDS = 600
export const OIDC_EXCHANGE_TTL_SECONDS = 120
const loginSchema = z.strictObject({
  email,
  password: z.string().min(1).max(200),
})
const hash = (value: string) =>
  createHash('sha256').update(value).digest('hex')
function sendError(res: import('express').Response, status: number, msg: string) {
  res.status(status).json(resp(status, msg))
}
function parseCookies(header: string) {
  const cookies: Record<string, string> = {}
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index < 0) continue
    const name = part.slice(0, index).trim()
    const value = part.slice(index + 1).trim()
    if (name) cookies[name] = value
  }
  return cookies
}
export function createAuthRouter(
  db: DatabaseConnection,
  auth: Auth,
  options: AuthRouterOptions,
) {
  const router = Router({ strict: true, caseSensitive: true })
  router.use((_, res, next) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Pragma', 'no-cache')
    next()
  })
  router.get('/config', (_, res) => {
    res.json({ mode: options.mode })
  })
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: options.loginLimit ?? 10,
    standardHeaders: false,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    handler: (_, res) => sendError(res, 429, 'Demasiados intentos'),
  })
  router.post(
    '/login',
    (_, res, next) => {
      if (options.mode !== 'local')
        return sendError(res, 404, 'No disponible')
      next()
    },
    loginLimiter,
    async (req, res, next) => {
      try {
        const parsed = loginSchema.safeParse(req.body)
        if (!parsed.success) {
          res.status(400).json(
            resp(
              400,
              'Datos inválidos',
              parsed.error.issues.map((issue) => ({
                campo: issue.path.join('.'),
                codigo: issue.code,
              })),
            ),
          )
          return
        }
        const user = await findLocalUser(db, parsed.data.email)
        const hashToCheck =
          user?.password_hash ?? (await dummyPasswordHash())
        const valid = await verifyPassword(
          parsed.data.password,
          hashToCheck,
        )
        const enabled =
          user &&
          valid &&
          user.activo &&
          user.roles.length > 0
        if (!enabled) {
          await recordAudit(db, {
            actor: user ? { userId: String(user.id), roleId: '0' } : null,
            action: 'auth.login',
            result: 'denied',
            reference: null,
          })
          sendError(res, 401, 'Credenciales inválidas')
          return
        }
        const accessToken = await signAccessToken(
          auth,
          user.id,
          user.roles,
        )
        await recordAudit(db, {
          actor: { userId: String(user.id), roleId: '0' },
          action: 'auth.login',
          result: 'ok',
          reference: String(user.id),
        })
        res.json({ accessToken })
      } catch (error) {
        next(error)
      }
    },
  )
  router.get('/oidc/start', async (req, res, next) => {
    if (options.mode !== 'oidc' || !options.oidc)
      return sendError(res, 404, 'No disponible')
    try {
      const state = randomBytes(32).toString('base64url')
      const nonce = randomBytes(32).toString('base64url')
      const browserSecret = randomBytes(32).toString('base64url')
      const authorization = await options.oidc.createAuthorization({
        state,
        nonce,
      })
      const result = await db.executeNonReaderSP('app.auth_oidc_iniciar', {
        state_hash: hash(state),
        browser_hash: hash(browserSecret),
        nonce,
        code_verifier: authorization.codeVerifier,
        expira_en: new Date(Date.now() + OIDC_ATTEMPT_TTL_MS),
      })
      if (result.status !== 200) {
        sendError(res, 503, 'No se pudo iniciar el acceso')
        return
      }
      res.append(
        'Set-Cookie',
        `${OIDC_BROWSER_COOKIE}=${browserSecret}; Path=${OIDC_BROWSER_COOKIE_PATH}; HttpOnly; Secure; SameSite=Lax; Max-Age=${OIDC_ATTEMPT_TTL_SECONDS}`,
      )
      res.redirect(302, authorization.url)
    } catch (error) {
      next(error)
    }
  })
  router.get('/oidc/callback', async (req, res, next) => {
    if (options.mode !== 'oidc' || !options.oidc)
      return sendError(res, 404, 'No disponible')
    const finish = (exchangeToken?: string) => {
      res.append(
        'Set-Cookie',
        `${OIDC_BROWSER_COOKIE}=; Path=${OIDC_BROWSER_COOKIE_PATH}; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
      )
      if (exchangeToken)
        res.append(
          'Set-Cookie',
          `${OIDC_COOKIE}=${exchangeToken}; Path=${OIDC_COOKIE_PATH}; HttpOnly; Secure; SameSite=Lax; Max-Age=${OIDC_EXCHANGE_TTL_SECONDS}`,
        )
      res.redirect(302, OIDC_RETURN_PATH)
    }
    try {
      const state = typeof req.query.state === 'string' ? req.query.state : ''
      const code = typeof req.query.code === 'string' ? req.query.code : ''
      const providerError =
        typeof req.query.error === 'string' ? req.query.error : ''
      const browserSecret =
        parseCookies(req.get('cookie') ?? '')[OIDC_BROWSER_COOKIE] ?? ''
      if (!state || !code || providerError || !browserSecret) {
        await recordAudit(db, {
          action: 'auth.oidc.callback',
          result: 'denied',
        })
        finish()
        return
      }
      const consumed = await db.readSets('app.auth_oidc_consumir', {
        state_hash: hash(state),
        browser_hash: hash(browserSecret),
        ahora: new Date(),
      })
      const attempt = consumed[0]?.[0]
      if (!attempt) {
        await recordAudit(db, {
          action: 'auth.oidc.callback',
          result: 'denied',
        })
        finish()
        return
      }
      const currentUrl = new URL(req.originalUrl, options.oidc.redirectUri)
      let identity: { iss: string; sub: string }
      try {
        identity = await options.oidc.exchangeCallback({
          currentUrl,
          state,
          nonce: String(attempt.nonce),
          codeVerifier: String(attempt.code_verifier),
        })
      } catch {
        await recordAudit(db, {
          action: 'auth.oidc.callback',
          result: 'denied',
        })
        finish()
        return
      }
      const account = await findExternalAccount(
        db,
        identity.iss,
        identity.sub,
      )
      if (!account || !account.activo || account.roles.length === 0) {
        await recordAudit(db, {
          action: 'auth.oidc.callback',
          result: 'denied',
        })
        finish()
        return
      }
      const exchangeToken = randomBytes(32).toString('base64url')
      const created = await db.executeNonReaderSP(
        'app.auth_oidc_crear_intercambio',
        {
          token_hash: hash(exchangeToken),
          usuario_id: account.id,
          expira_en: new Date(
            Date.now() + OIDC_EXCHANGE_TTL_SECONDS * 1000,
          ),
        },
      )
      if (created.status !== 200) {
        await recordAudit(db, {
          actor: { userId: String(account.id), roleId: '0' },
          action: 'auth.oidc.callback',
          result: 'rejected',
          reference: String(account.id),
        })
        finish()
        return
      }
      await recordAudit(db, {
        actor: { userId: String(account.id), roleId: '0' },
        action: 'auth.oidc.callback',
        result: 'ok',
        reference: String(account.id),
      })
      finish(exchangeToken)
    } catch (error) {
      next(error)
    }
  })
  router.post('/oidc/exchange', async (req, res, next) => {
    if (options.mode !== 'oidc' || !options.oidc)
      return sendError(res, 404, 'No disponible')
    const clearCookie = () => {
      res.setHeader(
        'Set-Cookie',
        `${OIDC_COOKIE}=; Path=${OIDC_COOKIE_PATH}; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
      )
    }
    try {
      const contentType = req.get('content-type') ?? ''
      const origin = req.get('origin')
      const expectedOrigin =
        options.corsOrigin || `${req.protocol}://${req.get('host')}`
      if (
        !/^application\/json\b/i.test(contentType) ||
        !origin ||
        origin !== expectedOrigin
      ) {
        await recordAudit(db, {
          action: 'auth.oidc.exchange',
          result: 'denied',
        })
        sendError(res, 403, 'Acceso denegado')
        return
      }
      const cookieValue = parseCookies(req.get('cookie') ?? '')[OIDC_COOKIE]
      clearCookie()
      if (!cookieValue) {
        await recordAudit(db, {
          action: 'auth.oidc.exchange',
          result: 'denied',
        })
        sendError(res, 401, 'Acceso no válido')
        return
      }
      const consumed = await db.readSets(
        'app.auth_oidc_consumir_intercambio',
        { token_hash: hash(cookieValue), ahora: new Date() },
      )
      const row = consumed[0]?.[0]
      const userId = Number(row?.usuario_id)
      if (!Number.isSafeInteger(userId) || userId <= 0) {
        await recordAudit(db, {
          action: 'auth.oidc.exchange',
          result: 'denied',
        })
        sendError(res, 401, 'Acceso no válido')
        return
      }
      const roles = await findUserRoles(db, userId)
      if (!roles.length) {
        await recordAudit(db, {
          actor: { userId: String(userId), roleId: '0' },
          action: 'auth.oidc.exchange',
          result: 'denied',
          reference: String(userId),
        })
        sendError(res, 401, 'Acceso no válido')
        return
      }
      const accessToken = await signAccessToken(auth, userId, roles)
      await recordAudit(db, {
        actor: { userId: String(userId), roleId: '0' },
        action: 'auth.oidc.exchange',
        result: 'ok',
        reference: String(userId),
      })
      res.json({ accessToken })
    } catch (error) {
      next(error)
    }
  })
  return router
}
