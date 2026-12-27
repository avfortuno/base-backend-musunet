import type { DatabaseConnection, Row, Params } from '../util/db.ts'
import type { Page } from '../validators/table.ts'
import { resp } from '../models/resp.ts'
const normalize = (s: string) =>
  s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const compare = new Intl.Collator('es-CL', {
  numeric: true,
  sensitivity: 'base',
})
export abstract class TableController {
  protected db: DatabaseConnection
  private procedure: string
  private mode: 'sql' | 'memory'
  constructor(
    procedure: string,
    db: DatabaseConnection,
    mode: 'sql' | 'memory' = 'sql',
  ) {
    this.db = db
    this.procedure = procedure
    this.mode = mode
  }
  async readTable(page: Page, params: Params = {}) {
    const { filter, sortColumn, sortDirection, pageIndex, pageSize } = page
    if (this.mode === 'sql') {
      const [rows, summary] = await this.db.readSets(this.procedure, {
        ...params,
        ...page,
      })
      const total = summary?.[0]?.totalRows
      if (
        !rows ||
        typeof total !== 'number' ||
        !Number.isSafeInteger(total) ||
        total < rows.length ||
        rows.length > pageSize
      )
        throw Error('Contrato de paginación inválido')
      return resp(200, 'OK', rows, total)
    }
    const [rows] = await this.db.readSets(this.procedure, params)
    const words = normalize(filter).split(/\s+/)
    const matches = rows.filter((row) => {
      const text = normalize(
        Object.values(row)
          .map((v) =>
            v instanceof Date ? v.toLocaleString('es-CL') : String(v ?? ''),
          )
          .join(' '),
      )
      return words.every((w) => text.includes(w))
    })
    const cmp = (a: Row, b: Row) => {
      const x = a[sortColumn],
        y = b[sortColumn]
      if (x instanceof Date && y instanceof Date)
        return x.getTime() - y.getTime()
      if (typeof x === 'number' && typeof y === 'number') return x - y
      return compare.compare(String(x ?? ''), String(y ?? ''))
    }
    matches.sort((a, b) => (sortDirection === 'desc' ? -1 : 1) * cmp(a, b))
    const first = pageIndex * pageSize
    return resp(
      200,
      'OK',
      matches.slice(first, first + pageSize),
      matches.length,
    )
  }
}
