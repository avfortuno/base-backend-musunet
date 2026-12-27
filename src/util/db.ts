import sql from 'mssql'
import { resp } from '../models/resp.ts'
export type Row = Record<string, unknown>
type Type = sql.ISqlType | (() => sql.ISqlType)
type Value = string | number | boolean | Date | Buffer | null
export type StoredProcedureParameter = { type: Type; val: Value }
export type Params = Record<string, Value | StoredProcedureParameter>
type Columns = Record<string, { type: Type; nullable?: boolean }>
type Catalog = Record<string, Columns>
const standard = { ok: sql.Int, err: sql.Int, msg: sql.NVarChar(500) }
function identifier(value: string) {
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(value))
    throw Error('Identificador inválido')
  return '[' + value + ']'
}
function bind(req: sql.Request, params: Params) {
  for (const [key, v] of Object.entries(params)) {
    identifier(key)
    if (v && typeof v === 'object' && 'type' in v && 'val' in v)
      req.input(key, v.type, v.val)
    else if (v === null) throw Error('Indica el tipo SQL del parámetro nulo')
    else if (typeof v === 'number') {
      if (!Number.isInteger(v) || v > 2147483647 || v < -2147483648)
        throw Error('Indica el tipo SQL numérico')
      req.input(key, sql.Int, v)
    } else if (typeof v === 'boolean') req.input(key, sql.Bit, v)
    else if (typeof v === 'string')
      req.input(key, sql.NVarChar(v.length > 4000 ? sql.MAX : 4000), v)
    else if (v instanceof Date) req.input(key, sql.DateTime2, v)
    else if (Buffer.isBuffer(v)) req.input(key, sql.VarBinary(sql.MAX), v)
    else throw Error('Parámetro inválido')
  }
  return req
}
export class DatabaseConnection {
  private pool: sql.ConnectionPool
  private catalog: Catalog
  private tx?: sql.Transaction
  constructor(
    pool: sql.ConnectionPool,
    catalog: Catalog = {},
    tx?: sql.Transaction,
  ) {
    this.pool = pool
    this.catalog = catalog
    this.tx = tx
  }
  get() {
    return sql
  }
  async init() {
    await this.connectWithDB()
  }
  createPool() {
    return this.pool.connect()
  }
  async connectWithDB() {
    return this.pool.connected ? this.pool : this.createPool()
  }
  close() {
    if (this.tx) throw Error('Transacción activa')
    return this.pool.close()
  }
  private request() {
    return (this.tx ?? this.pool).request()
  }
  async transaction<T>(fn: (db: DatabaseConnection) => Promise<T>) {
    if (this.tx) throw Error('Transacción anidada')
    const tx = this.pool.transaction()
    await tx.begin()
    try {
      const result = await fn(
        new DatabaseConnection(this.pool, this.catalog, tx),
      )
      await tx.commit()
      return result
    } catch (e) {
      try {
        await tx.rollback()
      } catch (rollback) {
        throw new AggregateError([e, rollback])
      }
      throw e
    }
  }
  buildReaderQuery(params: Params = {}) {
    return bind(this.request(), params)
  }
  buildNonReaderQuery(
    params: Params = {},
    outputs: Record<string, Type> = standard,
  ) {
    const request = this.buildReaderQuery(params)
    for (const [key, type] of Object.entries(outputs)) {
      identifier(key)
      request.output(key, type)
    }
    return request
  }
  buildLogInsertQuery(params: Params = {}) {
    return this.buildNonReaderQuery(params, { ...standard, log_id: sql.Int })
  }
  async readSets(sp: string, params: Params = {}) {
    const result = await this.buildReaderQuery(params).execute<Row>(sp)
    return result.recordsets as Row[][]
  }
  async executeReaderSP(sp: string, params: Params = {}) {
    const sets = await this.readSets(sp, params)
    return { ...resp(200, 'OK', sets[0] ?? []), recordsets: sets }
  }
  buildResponse(result: sql.IProcedureResult<Row>, keys: string[]) {
    const output = result.output
    const failed =
      output.ok === 0 || (typeof output.err === 'number' && output.err !== 0)
    return {
      ...resp(failed ? 422 : 200, output.msg ?? 'OK', result.recordset ?? []),
      result: {
        output,
        outBinds: keys.map((k) => output[k]),
        rowsAffected: result.rowsAffected,
        returnValue: result.returnValue,
        recordsets: result.recordsets,
      },
    }
  }
  async executeNonReaderSP(
    sp: string,
    params: Params = {},
    outputs: Record<string, Type> = standard,
  ) {
    const result = await this.buildNonReaderQuery(params, outputs).execute<Row>(
      sp,
    )
    return this.buildResponse(result, Object.keys(outputs))
  }
  async executeLogInsertSP(sp: string, params: Params = {}) {
    const result = await this.buildLogInsertQuery(params).execute<Row>(sp)
    return this.buildResponse(result, ['ok', 'err', 'msg', 'log_id'])
  }
  private target(table: string, keys: string[]) {
    const parts = table.split('.')
    if (parts.length !== 2 || !Object.hasOwn(this.catalog, table))
      throw Error('Tabla no registrada')
    const columns = this.catalog[table]
    if (
      !keys.length ||
      new Set(keys).size !== keys.length ||
      keys.some((k) => !Object.hasOwn(columns, k))
    )
      throw Error('Columnas inválidas')
    return {
      name: parts.map(identifier).join('.'),
      names: keys.map(identifier),
      columns,
    }
  }
  async executeInsert(table: string, values: Record<string, Value>) {
    const keys = Object.keys(values)
    const { name, names, columns } = this.target(table, keys)
    const request = this.request()
    const slots = keys.map((k, i) => {
      request.input('v' + i, columns[k].type, values[k])
      return '@v' + i
    })
    const result = await request.query(
      'INSERT INTO ' +
        name +
        ' (' +
        names.join(',') +
        ') VALUES (' +
        slots.join(',') +
        ')',
    )
    return resp(200, 'OK', { rowsAffected: result.rowsAffected[0] })
  }
  async executeBulkInsert(table: string, keys: string[], rows: Value[][]) {
    const { columns } = this.target(table, keys)
    if (!rows.length) return resp(200, 'OK', { rowsAffected: 0 })
    const batch = new sql.Table(table)
    batch.create = false
    for (const k of keys)
      batch.columns.add(k, columns[k].type, {
        nullable: columns[k].nullable ?? false,
      })
    for (const row of rows) {
      if (row.length !== keys.length) throw Error('Fila de tamaño inválido')
      batch.rows.add(...row)
    }
    const result = await this.request().bulk(batch, {
      checkConstraints: true,
      fireTriggers: true,
    })
    return resp(200, 'OK', { rowsAffected: result.rowsAffected })
  }
  async executeDeleteRecords(
    table: string,
    key: string,
    value: string | number,
  ) {
    const { name, names, columns } = this.target(table, [key])
    if (value == null) throw Error('Falta el valor del filtro')
    const result = await this.request()
      .input('v', columns[key].type, value)
      .query('DELETE FROM ' + name + ' WHERE ' + names[0] + '=@v')
    return resp(200, 'OK', { rowsAffected: result.rowsAffected[0] })
  }
  async executeDeleteAllRecords(table: string, confirm: string) {
    if (
      !Object.hasOwn(this.catalog, table) ||
      confirm !== table ||
      table.split('.').length !== 2
    )
      throw Error('Confirma la tabla registrada')
    const result = await this.request().query(
      'DELETE FROM ' + table.split('.').map(identifier).join('.'),
    )
    return resp(200, 'OK', { rowsAffected: result.rowsAffected[0] })
  }
}
