# Etapa 1 · Base reproducible

## Specs

S1. Poder preparar una copia limpia, compilar y ejecutar las pruebas sin una base de producción. Distinguir pruebas omitidas de aprobadas.

S2. Conservar las cinco operaciones de items, sus permisos, el formato de respuesta y el paginado de Angular. Generar clientes sin modificar el proyecto original.

## Tasks

- [x] D1 · Codex · Revisar contratos y documentar la línea base.
- [x] V1 · OpenCode · Desde una copia limpia sin .env ni node_modules registrar versiones de Node 24 y npm. Ejecutar npm ci, npm run build, npm test, npm audit y npm audit --omit=dev. Anotar códigos de salida, conteos y hallazgos sin secretos. Si falla la instalación, separar problemas de red de fallos del código y devolver el diagnóstico. Evitar actualizaciones automáticas.
- [x] V1 · En esa copia ejecutar npm run module -- clientes, repetir build y test y verificar registro, rutas y cinco SP. Ejecutar npm run test:sql solo si ya existe un entorno de prueba aislado configurado con SQL_TEST=1 y NODE_ENV=test. En otro caso marcar SQL pendiente. No instalar esquemas en bases existentes.
- [x] R1 · Codex · Aprobar la base reproducible. Integración SQL pendiente de prueba real.
- [x] P1 · OpenCode · Verificar origin y main, remoto aún vacío y archivos preparados. Publicar la base revisada con commit inicial y push -u origin main. Detener ante divergencias o secretos. Comprobar SHA remoto e informar. Sin etapa 2.

## Log

2026-12-27 · D1. Coinciden verbos, rutas, rol, token y respuesta del CRUD en revisión estática. Generador probado en copia temporal. Node 24.16.0 aceptó 23 archivos con node --check. npm ping indicó ENOTFOUND para registry.npmjs.org. Instalación offline incompleta por undici-types. Las tres suites no cargaron por falta de jose y mssql. Sin resultado de compilación o integración.

2026-12-27 · V1. Repo Git local inicializado en rama main con origin https://github.com/avfortuno/base-backend-musunet.git. git ls-remote origin salió 0 sin refs: remoto vacío, sin historial que sobrescribir. .gitignore ampliado con .atl/, coverage/, *.log, *.tsbuildinfo, tmp/, .tmp/, .DS_Store y Thumbs.db; .env.example conservado como plantilla sin secretos. Copia limpia en %LOCALAPPDATA%\Temp\opencode\musunet-v1-clean sin .env ni node_modules. Versiones: Node v24.16.0, npm 11.13.0. npm ci exit 0 (152 paquetes instalados, 153 auditados, 0 vulnerabilidades). npm run build exit 0. npm test exit 0: 11 pruebas, 10 aprobadas, 1 omitida (SQL Server real). npm audit exit 0: 0 vulnerabilidades. npm audit --omit=dev exit 0: 0 vulnerabilidades. En la copia: npm run module -- clientes exit 0; build exit 0; test exit 0: 12 pruebas, 11 aprobadas, 1 omitida. Registro verificado en src/routes/index.ts (clientes: clientesRouter) y 5 rutas: POST /table, POST /crear, POST /obtener, PUT /actualizar, DELETE /eliminar. sql/clientes.sql con 5 SP: app.clientes_listar, app.clientes_crear, app.clientes_obtener, app.clientes_actualizar, app.clientes_eliminar. test:sql no ejecutado: no hay .env.test ni SQL_TEST=1 con NODE_ENV=test aislados; SQL pendiente. Sin cambios de código en el proyecto original salvo .gitignore. Commit y push a main quedan pendientes de aprobación técnica R1 de Codex.

2026-12-27 · R1. Codex comprobó main sin commits, origin del backend, exclusiones, plantilla sin credenciales y archivos candidatos. Se acepta la evidencia V1 de OpenCode sin repetir build, pruebas ni auditorías. Aprobado P1 para https://github.com/avfortuno/base-backend-musunet.git. SQL real sigue pendiente por falta de entorno aislado. Usar proyecto explícito musunet-api-sqlserver en Engram por conflicto de detección tras git init.

2026-12-27 · P1. Verificados origin (https://github.com/avfortuno/base-backend-musunet.git), rama main y remoto vacío con git ls-remote (exit 0, sin refs). 39 archivos preparados; revisión de lista sin .env real, node_modules, dist, .atl ni temporales; .env.example (plantilla sin valores) incluido como único archivo .env. Commit inicial a97767ff6bf276789f69b0aaa902c2824e915d26 "chore: initialize MUSUNET SQL Server backend starter". push -u origin main exit 0. git ls-remote origin refs/heads/main devuelve a97767ff6bf276789f69b0aaa902c2824e915d26, igual al SHA local. Sin force push. Etapa 1 cerrada; etapa 2 no iniciada. Actualizaciones de ODD, HANDOFF y Engram posteriores al commit quedan locales para revisión de Codex.

## Etapas posteriores pendientes

2. Revisar librería SQL y plantillas. 3. Coordinar fase 3B con MUSUNET-Angular-Starter/docs/authentication.md. S2A cubre usuarios y login local por defecto. S2B cubre OIDC opcional por despliegue. La API elige el modo y emite el JWT interno. Un error del proveedor nunca activa login local. No confundir V1 de esta etapa con V1 de integración del frontend.

4. Administración de usuarios y privilegios. 5. Auditoría y validadores. 6. Generador y migraciones. 7. Integración Angular en ambos modos. 8. Docker, CI/CD y documentación. Cada etapa requiere criterios y relevo propios.
