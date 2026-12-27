import sql from 'mssql'
import type { DatabaseConnection } from '../util/db.ts'
export type AuditActor = { userId: string; roleId: string }
export type AuditEvent = {
  actor?: AuditActor | null
  action: string
  result: string
  reference?: string | null
}
function actorId(value: string | undefined) {
  if (!value) return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
}
export async function recordAudit(db: DatabaseConnection, event: AuditEvent) {
  const response = await db.executeNonReaderSP('app.auditoria_registrar', {
    actor_id: { type: sql.Int, val: actorId(event.actor?.userId) },
    rol_id: { type: sql.Int, val: actorId(event.actor?.roleId) },
    accion: event.action.slice(0, 100),
    resultado: event.result.slice(0, 30),
    referencia: {
      type: sql.NVarChar(100),
      val: event.reference ? event.reference.slice(0, 100) : null,
    },
  })
  if (response.status !== 200) throw Error('No se pudo registrar la auditoría')
  return response
}
export async function runAudited<T extends { status: number }>(
  db: DatabaseConnection,
  actor: AuditActor,
  action: string,
  work: (tx: DatabaseConnection) => Promise<T>,
  reference: (result: T) => string | undefined,
): Promise<T> {
  let rejection: T | undefined
  try {
    return await db.transaction(async (tx) => {
      const result = await work(tx)
      if (result.status >= 400) {
        rejection = result
        throw result
      }
      await recordAudit(tx, {
        actor,
        action,
        result: 'ok',
        reference: reference(result),
      })
      return result
    })
  } catch (error) {
    if (rejection !== undefined && error === rejection) {
      await recordAudit(db, {
        actor,
        action,
        result: 'rejected',
        reference: null,
      })
      return rejection
    }
    throw error
  }
}
