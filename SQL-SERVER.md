# DatabaseConnection · migración desde Oracle

La implementación vive en src/util/db.ts. La instancia se crea en src/index.ts y se inyecta en cada controller. El pool se comparte y cada operación obtiene su propio Request. Los métodos conservan la intención de la biblioteca anterior. Cambian las firmas de entrada, los tipos del driver y el tratamiento de errores. Los paquetes PL/SQL propios de cada negocio deben reescribirse en T-SQL.

| Operación | Uso en SQL Server |
|---|---|
| get, init, createPool, connectWithDB, close | Driver mssql y ciclo de vida del pool. Cierra solo al detener la aplicación. |
| executeReaderSP | Primer SELECT en data y todos en recordsets. readSets devuelve los conjuntos directamente. |
| executeNonReaderSP | OUTPUT por nombre, con copia ordenada en result.outBinds. |
| executeLogInsertSP | Agrega log_id como cuarta salida. |
| buildReaderQuery, buildNonReaderQuery, buildLogInsertQuery | Preparan Request con input y output. Ejecuta con .execute('esquema.procedimiento'). |
| buildResponse | Convierte el resultado y sus salidas al formato compartido. |
| executeInsert | Inserta un objeto mediante parámetros. |
| executeBulkInsert | Usa sql.Table y bulk con columnas tipadas, restricciones y triggers. |
| executeDeleteRecords | Exige columna y valor. Borra todas las coincidencias. |
| executeDeleteAllRecords | Requiere repetir el nombre registrado. No se expone en HTTP. |
| transaction | Confirma al terminar y revierte ante excepción. |

## Ejemplos dentro de un controller

```ts
const db = this.db
const sql = db.get()
const lectura = await db.executeReaderSP('app.items_obtener', {id: 1})
const cambio = await db.executeNonReaderSP('app.items_renombrar', {id:1,nombre:'Nuevo'})
const [ok,err,msg] = cambio.result.outBinds
const log = await db.executeLogInsertSP('app.log_insertar', {detalle:'Operación terminada'})
const logId = log.result.output.log_id
```

Los parámetros son objetos con nombres sin @. En vez de BIND_IN usa el objeto de valores. En vez de BIND_OUT usa un mapa ordenado de tipos como tercer argumento. Por defecto las salidas son ok INT, err INT y msg NVARCHAR(500). Para un SP sin salidas pasa {}. El código RETURN se lee en result.returnValue. Ejemplo de firma personalizada para un procedimiento del proyecto.

```ts
const r = await db.executeNonReaderSP('ventas.registrar', {
  monto:{type:sql.Decimal(18,2),val:1250.50},
  fecha:{type:sql.DateTime2,val:new Date()},
  nota:{type:sql.NVarChar(250),val:null}
}, {ventaId:sql.Int})
```

Los enteros simples usan Int, los booleanos Bit y las cadenas NVarChar. Indica tipos para nulos, decimales o números fuera del rango Int. Para identificadores grandes evita perder precisión al convertir a Number. Pasa nombres de procedimientos constantes y parámetros validados. No envíes objetos de Request directamente al driver.

## Operaciones directas

Registra tablas y tipos de columnas en el catálogo del constructor en src/index.ts. El catálogo inicial incluye app.items. Es independiente del generador porque los módulos usan procedimientos. Concede permisos directos solo donde corresponda.

```ts
await db.transaction(async tx => {
  await tx.executeInsert('app.items',{nombre:'Primero'})
  await tx.executeBulkInsert('app.items',['nombre'],[['Segundo'],['Tercero']])
  const r = await tx.executeNonReaderSP('app.items_renombrar',{id:1,nombre:'Revisado'})
  if (!r.ok) throw Error('Cambio rechazado')
})
await db.executeDeleteRecords('app.items','id',12)
```

Usa tx en todas las operaciones de la transacción, en secuencia. La librería propaga errores técnicos al middleware. Un rechazo funcional de un SP se devuelve como respuesta 422 y necesita una excepción explícita para provocar rollback. Para archivos grandes divide las filas en lotes. El borrado completo usa dos veces el nombre de tabla como confirmación programática y debe reservarse para tareas administrativas.
