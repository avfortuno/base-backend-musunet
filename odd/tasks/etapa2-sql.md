# Etapa 2 · Librería SQL y plantillas

## Specs

S1. Conservar el contrato documentado de transaction. Un SP puede devolver 422 sin lanzar. En una operación compuesta el consumidor debe poder abortar explícitamente y recuperar el rechazo original. No alterar la semántica de los callbacks genéricos.

S2. Verificar el contrato de parámetros y operaciones masivas sin depender de SQL Server. Distinguir validación local de integración real.

S3. Un módulo generado debe funcionar por SP sin registrar acceso directo en el catálogo. Conservar cinco acciones y la paginación Angular. El ejemplo items_renombrar es exclusivo de items.

## Tasks

- [x] D2 · Codex · Revisar implementación, pruebas, documentación y plantilla.
- [x] V2A · OpenCode · Solo test/db.test.mjs y SQL-SERVER.md más registros de continuidad. Ampliar dobles y pruebas de S1 y S2. Documentar un ejemplo completo que aborte tras una escritura y un rechazo funcional, devolviendo el 422 original fuera de la transacción sin ocultar errores técnicos.
- [x] R2A · Codex · Aprobada. Se aclaró el efecto de la inserción del ejemplo.
- [x] V2B · OpenCode · Prueba automatizada de generación aislada para S3 en test/module.test.mjs.
- [ ] R2B · Codex · Integrada en la revisión final de odd/tasks/entrega-integral.md. OpenCode corrige primero el EPERM del enlace temporal y continúa con las etapas restantes.

## Aceptación V2A

1. Simular una escritura seguida de un SP con ok=0, err=1 y mensaje. Verificar estado 422, mensaje y outBinds. Probar que devolver el resultado normalmente confirma y que lanzar explícitamente el rechazo produce un rollback, cero commits y preserva la respuesta. Verificar que un fallo técnico se propaga y que un rollback fallido conserva ambas causas.
2. Cubrir nulo tipado frente a nulo implícito, decimal tipado frente a decimal implícito y entero fuera de rango sin tipo. Comprobar que los casos inválidos no ejecutan el SP. Lote vacío devuelve cero sin llamar a bulk y claves duplicadas fallan antes del envío.
3. Usar los dobles existentes y node:test. Ejecutar npm run build y npm test con dependencias del lockfile en copia limpia. Registrar resultados y omisiones. Si una prueba revela discrepancia, entregar reproducción a R2A sin editar producción. Sin cambios de dependencias, esquemas, frontend, commit ni push.

## Aceptación V2B

1. Usar node:test y una carpeta temporal única con limpieza en finally. Copiar solo lo necesario, sin secretos. Ejecutar el generador real para clientes con cwd aislado. Resolver dependencias desde el proyecto sin reinstalar en cada prueba. No invocar npm test desde la prueba.
2. Verificar registro único y conservación de items. Ejercitar las cinco rutas generadas con un doble de readSets sin catálogo y comprobar verbos, procedimientos, parámetros, filas y totalRows con paginación. Confirmar en el SQL generado los cinco SP sin referencias a items ni renombrar. Distinguir esta verificación de una ejecución SQL real.
3. Repetir la generación del mismo nombre y comprobar rechazo sin sobrescribir archivos ni registro. Verificar que la raíz real queda intacta. Ejecutar build y suite completa, registrar resultados. Solo prueba y continuidad. Ante discrepancias entregar reproducción. Sin cambios productivos, dependencias, commit ni push.

## Log

2026-12-27 · R2A. Codex reprodujo tsc --noEmit con salida 0, 10 de 10 pruebas de db y suite completa con 16 aprobadas, una omitida y cero fallos. SQL real pendiente. Aprobada V2A. Relevo V2B.

2026-12-27 · D2. src/util/db.ts confirma cuando el callback resuelve. SQL-SERVER.md documenta la excepción explícita. test/db.test.mjs cubre éxito y excepción simple, sin probar el rechazo funcional compuesto. La plantilla SQL omite deliberadamente el sexto SP de ejemplo. Integración real pendiente de entorno aislado. Conservar los cambios documentales locales de P1.

2026-12-27 · V2A. Tocados solo test/db.test.mjs, SQL-SERVER.md y registros de continuidad; sin cambios en código productivo, dependencias, esquemas SQL, frontend, commits ni push. Dobles existentes ampliados con resultado, fallo de ejecución y fallo de rollback configurables sin cambiar su semántica. Pruebas S1: rechazo funcional 422 devuelto normalmente confirma (status 422, mensaje, outBinds [0,1,mensaje], 1 commit, 0 rollback); lanzar el rechazo revierte con 0 commits y preserva el mismo objeto de respuesta 422; fallo técnico se propaga con la misma instancia y revierte; rollback fallido rechaza AggregateError con las dos causas originales. Pruebas S2: nulo y decimal tipados se aceptan; nulo implícito, decimal implícito y entero fuera de rango sin tipo fallan antes de ejecutar el SP; lote vacío devuelve rowsAffected 0 sin llamar a bulk; claves duplicadas fallan antes del envío. SQL-SERVER.md documenta ejemplo completo de controller que aborta tras una escritura, devuelve el 422 original fuera de la transacción y deja propagar errores técnicos y fallos de rollback. Copia limpia en %LOCALAPPDATA%\Temp\opencode\musunet-v2a-clean sin .env ni node_modules: Node v24.16.0, npm 11.13.0; npm ci exit 0 (152 paquetes, 0 vulnerabilidades); npm run build exit 0; npm test exit 0 (17 pruebas: 16 aprobadas, 1 omitida SQL Server real). Sin discrepancias ni reproducción pendiente. test:sql no ejecutado; SQL pendiente de entorno aislado. Control devuelto a Codex para R2A.

2026-12-27 · R2B/V2B portabilidad. Codex reprodujo EPERM en symlinkSync. test/module.test.mjs crea la copia con mkdtemp bajo `tmp/` de la raíz, resuelve node_modules por ascendencia sin enlaces ni permisos elevados, verifica ruta, copia solo entradas necesarias, limpia solo su copia en finally y conserva sus cinco subpruebas y el snapshot de raíz intacta. Se ajusta la copia aislada para partir sin artefactos/registro previos del módulo objetivo, permitiendo ejecutar la suite tras generar clientes en una copia del starter. R2B queda integrada en la revisión final de odd/tasks/entrega-integral.md.

2026-12-27 · V2B. Creado test/module.test.mjs con node:test. Cada ejecución usa una carpeta única con mkdtemp, copia solo src, sql, scripts/template y package.json sin secretos, enlaza node_modules del proyecto con junction sin reinstalar y ejecuta scripts/module.mjs real para clientes con cwd aislado; limpieza en finally; no invoca npm test. Verificaciones: registro único (una importación y una entrada de clientesRouter) y conservación de items en registro y archivos; importación del registro aislado expone módulos clientes e items; cinco rutas ejercitadas con Express y doble solo con readSets sin catálogo: POST /table llama app.clientes_listar con pageIndex, pageSize, filter, sortColumn y sortDirection y devuelve filas y totalRows; POST /crear (201, nombre recortado), POST /obtener, PUT /actualizar y DELETE /eliminar llaman su SP con los parámetros esperados; POST /eliminar devuelve 404 sin invocar SP. SQL generado inspeccionado estructuralmente: cinco SP app.clientes_* sin referencias a items ni renombrar; sin ejecución SQL real. Repetir clientes en la misma copia falla con "Revisar registro o módulo duplicado" sin cambiar archivos ni registro. Snapshot de la raíz real igual antes y después; no se crean archivos clientes en la raíz. Copia limpia sin .env ni node_modules: Node v24.16.0, npm 11.13.0; npm ci exit 0 (152 paquetes, 0 vulnerabilidades); npm run build exit 0; npm test exit 0 (23 pruebas: 22 aprobadas, 1 omitida SQL Server real; incluye las 5 subpruebas del generador). Sin discrepancias. Solo prueba y continuidad; sin cambios productivos, dependencias, commit ni push. Control devuelto a Codex para R2B.
