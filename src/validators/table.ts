import { z } from 'zod'
const integer = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.int().nonnegative())
export function tableSchema(columns: readonly [string, ...string[]]) {
  return z.strictObject({
    filter: z.string().trim().max(120).default(''),
    sortColumn: z.enum(columns).default(columns[0]),
    sortDirection: z
      .enum(['asc', 'desc', ''])
      .transform((d) => d || 'asc')
      .default('asc'),
    pageIndex: integer.pipe(z.number().max(20_000_000)).default(0),
    pageSize: integer.pipe(z.number().min(1).max(100)).default(10),
  })
}
export type Page = z.output<ReturnType<typeof tableSchema>>
export const id = z.int().positive().max(2147483647)
export const name = z.string().trim().min(1).max(120)
