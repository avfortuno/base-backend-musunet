import { z } from 'zod'
import { id, name, tableSchema } from './table.ts'
export const table = tableSchema(['id', 'nombre'])
export const create = z.strictObject({ nombre: name })
export const byId = z.strictObject({ id })
export const update = create.extend({ id })
