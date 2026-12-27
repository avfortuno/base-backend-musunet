import { Router } from 'express'
import { ItemsController } from '../controllers/items.controller.ts'
import * as schema from '../validators/items.ts'
import type { DatabaseConnection } from '../util/db.ts'
import { action } from './action.ts'

export function itemsRouter(db: DatabaseConnection) {
  const router = Router({ strict: true, caseSensitive: true })
  const controller = new ItemsController(db)
  router.post(
    '/table',
    action(schema.table, (q) => controller.readTable(q), 'query'),
  )
  router.post(
    '/crear',
    action(schema.create, (x) => controller.create(x)),
  )
  router.post(
    '/obtener',
    action(schema.byId, (x) => controller.read(x)),
  )
  router.put(
    '/actualizar',
    action(schema.update, (x) => controller.update(x)),
  )
  router.delete(
    '/eliminar',
    action(schema.byId, (x) => controller.delete(x)),
  )
  return router
}
