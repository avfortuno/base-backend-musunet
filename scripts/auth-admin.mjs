import sql from 'mssql'
import { config, connection } from '../src/config.ts'
import { DatabaseConnection } from '../src/util/db.ts'
import { hashPassword } from '../src/auth/password.ts'
import { email as emailSchema } from '../src/validators/common.ts'
import { recordAudit } from '../src/services/audit.ts'
import { ADMIN_PRIVILEGES } from './lib/admin-privileges.mjs'
import { resolveCliIdentity } from './lib/oidc-cli.mjs'

function parseArgs(argv) {
  const [command, ...rest] = argv
  const options = {}
  for (let i = 0; i < rest.length; i += 2) {
    const key = rest[i]
    const value = rest[i + 1]
    if (!key?.startsWith('--') || value === undefined)
      throw Error('Usa --clave valor')
    options[key.slice(2)] = value
  }
  return { command, options }
}
function readSecret(prompt) {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      let data = ''
      process.stdin.setEncoding('utf8')
      process.stdin.on('data', (chunk) => {
        data += chunk
      })
      process.stdin.on('end', () =>
        resolve((data.split(/\r?\n/)[0] ?? '').trim()),
      )
      return
    }
    process.stdout.write(prompt)
    process.stdin.setRawMode(true)
    process.stdin.resume()
    process.stdin.setEncoding('utf8')
    let value = ''
    const cleanup = () => {
      process.stdin.setRawMode(false)
      process.stdin.pause()
      process.stdin.off('data', onData)
    }
    const onData = (chunk) => {
      for (const char of chunk) {
        if (char === '\r' || char === '\n') {
          cleanup()
          process.stdout.write('\n')
          resolve(value)
          return
        }
        if (char === '\u0003') {
          cleanup()
          reject(Error('Cancelado'))
          return
        }
        if (char === '\u007f') {
          if (value) value = value.slice(0, -1)
        } else if (char >= ' ') value += char
      }
    }
    process.stdin.on('data', onData)
  })
}
const outputs = {
  ok: sql.Int,
  err: sql.Int,
  msg: sql.NVarChar(500),
  usuario_id: sql.Int,
}
async function bootstrapAdmin(db, options) {
  const parsedEmail = emailSchema.safeParse(options.email ?? '')
  if (!parsedEmail.success) throw Error('Correo inválido')
  const nombre = String(options.nombre ?? '').trim()
  if (!nombre || nombre.length > 120) throw Error('Nombre inválido')
  const role = String(options.role ?? 'admin').trim()
  if (!role || role.length > 80) throw Error('Rol inválido')
  const privileges = options.privileges
    ? String(options.privileges)
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean)
    : ADMIN_PRIVILEGES
  const identity = resolveCliIdentity(options, config, {
    required: config.AUTH_MODE === 'oidc',
  })
  const password = await readSecret('Contraseña (entrada oculta): ')
  if (password.length < 12 || password.length > 200)
    throw Error('La contraseña requiere entre 12 y 200 caracteres')
  const password_hash = await hashPassword(password)
  let rejection
  try {
    return await db.transaction(async (tx) => {
      const result = await tx.executeNonReaderSP(
        'app.ops_bootstrap_admin',
        {
          email: parsedEmail.data,
          nombre,
          password_hash,
          rol_nombre: role,
          privilegios_json: JSON.stringify(privileges),
          auth_mode: config.AUTH_MODE,
          oidc_issuer: {
            type: sql.NVarChar(500),
            val: config.OIDC_ISSUER ?? null,
          },
          oidc_emisor: {
            type: sql.NVarChar(500),
            val: identity?.issuer ?? null,
          },
          oidc_sujeto: {
            type: sql.NVarChar(255),
            val: identity?.subject ?? null,
          },
        },
        {
          ...outputs,
          rol_id: sql.Int,
        },
      )
      if (result.status !== 200) {
        rejection = result
        throw result
      }
      const userId = Number(result.result.output.usuario_id)
      await recordAudit(tx, {
        action: 'ops.bootstrap_admin',
        result: 'ok',
        reference: String(userId),
      })
      return { userId, roleId: Number(result.result.output.rol_id) }
    })
  } catch (error) {
    if (rejection && error === rejection)
      throw Error(String(rejection.msg ?? 'No se pudo crear administrador'))
    throw error
  }
}
async function assignIdentity(db, options) {
  const parsedEmail = emailSchema.safeParse(options.email ?? '')
  if (!parsedEmail.success) throw Error('Correo inválido')
  const identity = resolveCliIdentity(options, config, { required: true })
  let rejection
  try {
    return await db.transaction(async (tx) => {
      const result = await tx.executeNonReaderSP(
        'app.ops_asignar_identidad',
        {
          email: parsedEmail.data,
          emisor: { type: sql.NVarChar(500), val: identity.issuer },
          sujeto: { type: sql.NVarChar(255), val: identity.subject },
          auth_mode: config.AUTH_MODE,
          oidc_issuer: {
            type: sql.NVarChar(500),
            val: config.OIDC_ISSUER ?? null,
          },
        },
        {
          ok: sql.Int,
          err: sql.Int,
          msg: sql.NVarChar(500),
          identidad_id: sql.Int,
        },
      )
      if (result.status !== 200) {
        rejection = result
        throw result
      }
      const identityId = Number(result.result.output.identidad_id)
      await recordAudit(tx, {
        action: 'ops.identity.assign',
        result: 'ok',
        reference: String(identityId),
      })
      return { identityId, email: parsedEmail.data }
    })
  } catch (error) {
    if (rejection && error === rejection)
      throw Error(String(rejection.msg ?? 'No se pudo asignar identidad'))
    throw error
  }
}
async function resetPassword(db, options) {
  const parsedEmail = emailSchema.safeParse(options.email ?? '')
  if (!parsedEmail.success) throw Error('Correo inválido')
  const password = await readSecret('Nueva contraseña (entrada oculta): ')
  if (password.length < 12 || password.length > 200)
    throw Error('La contraseña requiere entre 12 y 200 caracteres')
  const password_hash = await hashPassword(password)
  let rejection
  try {
    return await db.transaction(async (tx) => {
      const result = await tx.executeNonReaderSP(
        'app.ops_restablecer_password',
        { email: parsedEmail.data, password_hash },
        outputs,
      )
      if (result.status !== 200) {
        rejection = result
        throw result
      }
      const userId = Number(result.result.output.usuario_id)
      await recordAudit(tx, {
        action: 'ops.password.reset',
        result: 'ok',
        reference: String(userId),
      })
      return { userId, email: parsedEmail.data }
    })
  } catch (error) {
    if (rejection && error === rejection)
      throw Error(String(rejection.msg ?? 'No se pudo restablecer contraseña'))
    throw error
  }
}
async function main() {
  const { command, options } = parseArgs(process.argv.slice(2))
  if (!['bootstrap-admin', 'reset-password', 'assign-identity'].includes(command))
    throw Error(
      'Uso: npm run auth-admin -- bootstrap-admin --email correo --nombre Nombre [--role admin] [--issuer url --subject sub] | reset-password --email correo | assign-identity --email correo --issuer url --subject sub',
    )
  const pool = await new sql.ConnectionPool(connection).connect()
  try {
    const db = new DatabaseConnection(pool)
    if (command === 'bootstrap-admin') {
      const result = await bootstrapAdmin(db, options)
      console.log(
        'Administrador creado: usuario_id=' +
          result.userId +
          ' rol_id=' +
          result.roleId +
          ' correo=' +
          options.email,
      )
    } else if (command === 'assign-identity') {
      const result = await assignIdentity(db, options)
      console.log(
        'Identidad asignada: identidad_id=' +
          result.identityId +
          ' correo=' +
          result.email,
      )
    } else {
      const result = await resetPassword(db, options)
      console.log(
        'Contraseña restablecida: usuario_id=' +
          result.userId +
          ' correo=' +
          result.email,
      )
    }
  } finally {
    await pool.close()
  }
}
await main()
