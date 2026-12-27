import { z } from 'zod'
import { id as idSchema, name, tableSchema } from '../validators/table.ts'
import { email } from '../validators/common.ts'
const roleIds = z
  .array(idSchema)
  .max(100)
  .transform((values) => [...new Set(values)])
const privilege = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(
    /^(GET|POST|PUT|PATCH|DELETE) \/api\/\S+$/,
    'Privilegio inválido',
  )
const privileges = z
  .array(privilege)
  .max(200)
  .transform((values) => [...new Set(values)])
const roleName = z.string().trim().min(1).max(80)
const password = z.string().min(12).max(200)
const issuer = z
  .string()
  .min(1)
  .max(500)
  .refine(
    (value) => {
      try {
        const url = new URL(value)
        return /^https?:$/.test(url.protocol)
      } catch {
        return false
      }
    },
    { message: 'Emisor inválido' },
  )
const subject = z.string().min(1).max(255)
export const userCreate = z.strictObject({
  email,
  nombre: name,
  password,
  activo: z.boolean().default(true),
  roles: roleIds.default([]),
})
export const userUpdate = z.strictObject({
  id: idSchema,
  email,
  nombre: name,
  activo: z.boolean(),
})
export const userAssignRoles = z.strictObject({
  id: idSchema,
  roles: roleIds,
})
export const byId = z.strictObject({ id: idSchema })
export const usersTable = tableSchema(['id', 'email', 'nombre', 'activo'])
export const roleCreate = z.strictObject({
  nombre: roleName,
  activo: z.boolean().default(true),
  esAdmin: z.boolean().default(false),
  privilegios: privileges.default([]),
})
export const roleUpdate = z.strictObject({
  id: idSchema,
  nombre: roleName,
  activo: z.boolean(),
  esAdmin: z.boolean(),
  privilegios: privileges,
})
export const rolesTable = tableSchema([
  'id',
  'nombre',
  'activo',
  'esAdmin',
])
export const identityCreate = z.strictObject({
  usuarioId: idSchema,
  emisor: issuer,
  sujeto: subject,
  activo: z.boolean().default(true),
})
export const identityUpdate = z.strictObject({
  id: idSchema,
  usuarioId: idSchema,
  emisor: issuer,
  sujeto: subject,
  activo: z.boolean(),
})
export const identitiesTable = tableSchema([
  'id',
  'usuarioId',
  'emisor',
  'sujeto',
  'activo',
])
