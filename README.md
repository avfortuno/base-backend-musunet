# MUSUNET · API base 1.0

Node 24, TypeScript estricto, Express 5, Zod y SQL Server. El módulo items funciona como ejemplo independiente. Guarda una copia limpia de esta base y crea un repositorio por proyecto. Cada aplicación necesita su propia base, secreto, emisor y audiencia.

## Primera ejecución

Desde la raíz, con Node 24 actualizado y npm, puedes compilar y probar sin servidor de datos.

```sh
npm ci
npm run build
npm test
npm run setup
```

Setup genera .env con una clave aleatoria y evita sobrescribirlo. Prepara una base vacía de desarrollo en SQL Server 2019 o superior, incluida Express, con compatibilidad 150 o superior y autenticación SQL por TCP. Completa DB_HOST, DB_PORT, DB_NAME, DB_USER y DB_PASSWORD. Usa comillas si la contraseña contiene #. Para certificado local autofirmado puedes usar DB_TRUST_CERT=true únicamente en desarrollo o pruebas.

```sh
npm run db
npm run dev
```

El instalador ejecuta los archivos sql en orden, en una transacción por archivo. Crea tablas ausentes y actualiza procedimientos del mismo nombre. Revisa el destino antes de usarlo. Los cambios de columnas en tablas existentes requieren migraciones explícitas. Separa la cuenta de instalación de la cuenta de ejecución. Para el CRUD basta permitir EXECUTE sobre los procedimientos necesarios. Las operaciones directas de la librería necesitan además los permisos de tabla correspondientes.

En otra terminal PowerShell prueba el circuito completo.

```powershell
$jwt = npm run --silent token
$headers = @{ Authorization = "Bearer $jwt"; rol = "1" }
$base = "http://localhost:3000/api/items"
Invoke-RestMethod -Method Post -Uri "$base/crear" -Headers $headers -ContentType "application/json" -Body '{"nombre":"Ejemplo"}'
Invoke-RestMethod -Method Post -Uri "$base/table?filter=ejemplo&sortColumn=nombre&sortDirection=asc&pageIndex=0&pageSize=10" -Headers $headers
```

GET /health comprueba el proceso. La conexión inicial se establece antes de escuchar. Para ejecutar compilado usa npm run build y npm start. El Dockerfile ejecuta dist/index.js y requiere las variables en tiempo de ejecución. Instala el esquema por separado.

## Crear otro módulo

```sh
npm run module -- clientes
npm run build
npm test
```

1. Ajusta sql/clientes.sql para tu entidad. El punto de partida incluye id, nombre y cinco procedimientos.
2. Modifica src/validators/clientes.ts y las columnas ordenables. Los tipos de entrada se infieren del esquema.
3. Añade reglas en src/controllers/clientes.controller.ts. El constructor selecciona el SP de listado. Usa this.db para las operaciones de la [librería SQL](SQL-SERVER.md).
4. En src/routes/clientes.router.ts conecta cada acción con su validador y su controller. El registro en src/routes/index.ts ya lo hizo el generador.
5. Ejecuta npm run db en desarrollo, reinicia la API y emite un token nuevo. Para personalizar futuros módulos edita scripts/template. Puedes retirar items del registro y quitar sus pruebas y scripts de ejemplo una vez reemplazados. Conserva la plantilla.

| Método | Ruta relativa a /api/clientes | Entrada |
|---|---|---|
| POST | /table | Parámetros en la URL |
| POST | /crear | {"nombre":"Ejemplo"} |
| POST | /obtener | {"id":1} |
| PUT | /actualizar | {"id":1,"nombre":"Nuevo"} |
| DELETE | /eliminar | {"id":1} |

El ejemplo hace borrado físico. Para incorporar una acción de negocio, agrega un esquema, un método de controller y una ruta como la siguiente. Crea también el SP y otorga el privilegio en el emisor.

```ts
router.post('/aprobar', action(schema.byId, (input, actor) =>
  controller.aprobar(input.id, actor.userId)))
// Dentro del controller
aprobar(id:number, usuario:string) {
  return this.db.executeNonReaderSP('app.clientes_aprobar',{id,usuario})
}
```

## Tabla compartida

El flujo es router → autenticación y privilegios del módulo → validación → controller → DatabaseConnection. El formato de salida incluye status, ok, err, msg, data y, en listados, totalRows.

- Con super('app.clientes_listar', db, 'sql'), el SP recibe filter, sortColumn, sortDirection, pageIndex y pageSize. Devuelve dos conjuntos, primero filas y luego una fila con totalRows. El total se calcula después del filtro y antes de paginar. El ejemplo usa una temporal en SQL Server. Para gran volumen revisa planes, índices y coste de la búsqueda por subcadena.
- Con super('app.clientes_listar', db, 'memory'), el SP entrega todo el listado y Node hace la búsqueda por palabras sin tildes, orden y corte. Úsalo con catálogos pequeños y un SP que devuelva todas las filas, sin OFFSET. El procedimiento generado por defecto ya pagina, debes cambiarlo para esta modalidad.
- readTable(page,{empresaId:123}) añade filtros específicos al SP. Declara cada parámetro también en SQL. Usa el contexto autenticado para acotar datos por usuario o empresa. La base por defecto comprueba permisos de ruta, sin aislamiento multiempresa.
- pageIndex parte de cero. pageSize admite 1 a 100. Los filtros son literales y la ordenación está limitada a columnas declaradas. Las reglas de comparación de SQL y JavaScript pueden variar para fechas, números en textos y caracteres especiales.

## Autorización

Cada módulo queda protegido al registrarse. Envía Authorization con Bearer y el JWT, más rol con el ID elegido. El token deja de viajar en el cuerpo y la API no lo renueva en cada respuesta. El script local emite permisos CRUD de desarrollo durante 15 minutos. Para producción conecta un emisor de confianza o adapta src/middleware/auth.ts a tu proveedor de identidad. No incluye login, usuarios, revocación ni refresh tokens.

El verificador espera HS256 con iss, aud, sub de tipo texto, iat, exp y roles. Ejemplo parcial para un lector.

```json
{"sub":"42","roles":[{"id":"1","privilegios":["POST /api/clientes/table","POST /api/clientes/obtener"]}]}
```

Configura NODE_ENV=production, HTTPS, origen CORS y secretos fuera del repositorio. Si usas un proxy configura trust proxy según la topología real. El límite de solicitudes en memoria es por proceso e IP. En múltiples instancias usa un almacén compartido. El registro de errores HTTP usa una referencia de diagnóstico. La escritura en app.eventos se invoca explícitamente.

## Verificación con SQL Server

Instala los scripts en una base exclusiva de ensayo. Crea .env.test con sus credenciales, NODE_ENV=test y SQL_TEST=1. Ejecuta npm run test:sql. Comprueba CRUD, página vacía, salida de SP, log, carga masiva y borrado filtrado dentro de una transacción revertida al final. Los contadores IDENTITY pueden avanzar. La suite normal omite esta prueba.
