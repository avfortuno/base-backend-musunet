import { TableController } from './table.ts'
import { resp } from '../models/resp.ts'
import type { DatabaseConnection, Params } from '../util/db.ts'
import type { z } from 'zod'
import type * as schema from '../validators/items.ts'

export class ItemsController extends TableController {
  constructor(db: DatabaseConnection) {
    super('app.items_listar', db, 'sql')
  }
  private async single(procedure: string, input: Params, status = 200) {
    const [rows] = await this.db.readSets(procedure, input)
    return rows.length
      ? resp(status, 'OK', rows[0])
      : resp(404, 'Registro inexistente')
  }
  create(input: z.output<typeof schema.create>) {
    return this.single('app.items_crear', input, 201)
  }
  read(input: z.output<typeof schema.byId>) {
    return this.single('app.items_obtener', input)
  }
  update(input: z.output<typeof schema.update>) {
    return this.single('app.items_actualizar', input)
  }
  delete(input: z.output<typeof schema.byId>) {
    return this.single('app.items_eliminar', input)
  }
}
