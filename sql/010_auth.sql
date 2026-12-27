IF OBJECT_ID(N'app.usuarios',N'U') IS NULL
BEGIN
 CREATE TABLE app.usuarios (
  id int IDENTITY(1,1) NOT NULL PRIMARY KEY,
  email nvarchar(254) NOT NULL,
  nombre nvarchar(120) NOT NULL,
  password_hash nvarchar(255) NOT NULL,
  activo bit NOT NULL CONSTRAINT DF_usuarios_activo DEFAULT (1),
  creado_en datetime2 NOT NULL CONSTRAINT DF_usuarios_creado DEFAULT (SYSUTCDATETIME()),
  actualizado_en datetime2 NOT NULL CONSTRAINT DF_usuarios_actualizado DEFAULT (SYSUTCDATETIME()),
  CONSTRAINT UQ_usuarios_email UNIQUE (email),
  CONSTRAINT CK_usuarios_email CHECK (LEN(TRIM(email)) > 0),
  CONSTRAINT CK_usuarios_nombre CHECK (LEN(TRIM(nombre)) > 0),
  CONSTRAINT CK_usuarios_hash CHECK (LEN(password_hash) >= 32)
 );
END;
GO
IF OBJECT_ID(N'app.roles',N'U') IS NULL
BEGIN
 CREATE TABLE app.roles (
  id int IDENTITY(1,1) NOT NULL PRIMARY KEY,
  nombre nvarchar(80) NOT NULL,
  activo bit NOT NULL CONSTRAINT DF_roles_activo DEFAULT (1),
  es_admin bit NOT NULL CONSTRAINT DF_roles_admin DEFAULT (0),
  creado_en datetime2 NOT NULL CONSTRAINT DF_roles_creado DEFAULT (SYSUTCDATETIME()),
  actualizado_en datetime2 NOT NULL CONSTRAINT DF_roles_actualizado DEFAULT (SYSUTCDATETIME()),
  CONSTRAINT UQ_roles_nombre UNIQUE (nombre),
  CONSTRAINT CK_roles_nombre CHECK (LEN(TRIM(nombre)) > 0)
 );
END;
GO
IF OBJECT_ID(N'app.privilegios',N'U') IS NULL
BEGIN
 CREATE TABLE app.privilegios (
  id int IDENTITY(1,1) NOT NULL PRIMARY KEY,
  clave nvarchar(160) NOT NULL,
  creado_en datetime2 NOT NULL CONSTRAINT DF_privilegios_creado DEFAULT (SYSUTCDATETIME()),
  CONSTRAINT UQ_privilegios_clave UNIQUE (clave),
  CONSTRAINT CK_privilegios_clave CHECK (LEN(TRIM(clave)) > 0)
 );
END;
GO
IF OBJECT_ID(N'app.rol_privilegios',N'U') IS NULL
BEGIN
 CREATE TABLE app.rol_privilegios (
  rol_id int NOT NULL,
  privilegio_id int NOT NULL,
  CONSTRAINT PK_rol_privilegios PRIMARY KEY (rol_id, privilegio_id),
  CONSTRAINT FK_rol_privilegios_rol FOREIGN KEY (rol_id) REFERENCES app.roles(id) ON DELETE CASCADE,
  CONSTRAINT FK_rol_privilegios_privilegio FOREIGN KEY (privilegio_id) REFERENCES app.privilegios(id) ON DELETE CASCADE
 );
END;
GO
IF OBJECT_ID(N'app.usuario_roles',N'U') IS NULL
BEGIN
 CREATE TABLE app.usuario_roles (
  usuario_id int NOT NULL,
  rol_id int NOT NULL,
  CONSTRAINT PK_usuario_roles PRIMARY KEY (usuario_id, rol_id),
  CONSTRAINT FK_usuario_roles_usuario FOREIGN KEY (usuario_id) REFERENCES app.usuarios(id) ON DELETE CASCADE,
  CONSTRAINT FK_usuario_roles_rol FOREIGN KEY (rol_id) REFERENCES app.roles(id) ON DELETE CASCADE
 );
END;
GO
IF OBJECT_ID(N'app.identidades_externas',N'U') IS NULL
BEGIN
 CREATE TABLE app.identidades_externas (
  id int IDENTITY(1,1) NOT NULL PRIMARY KEY,
  usuario_id int NOT NULL,
  emisor nvarchar(500) COLLATE Latin1_General_100_BIN2 NOT NULL,
  sujeto nvarchar(255) COLLATE Latin1_General_100_BIN2 NOT NULL,
  activo bit NOT NULL CONSTRAINT DF_identidades_activo DEFAULT (1),
  creado_en datetime2 NOT NULL CONSTRAINT DF_identidades_creado DEFAULT (SYSUTCDATETIME()),
  actualizado_en datetime2 NOT NULL CONSTRAINT DF_identidades_actualizado DEFAULT (SYSUTCDATETIME()),
  CONSTRAINT UQ_identidades_emisor_sujeto UNIQUE (emisor, sujeto),
  CONSTRAINT FK_identidades_usuario FOREIGN KEY (usuario_id) REFERENCES app.usuarios(id) ON DELETE CASCADE,
  CONSTRAINT CK_identidades_emisor CHECK (LEN(TRIM(emisor)) > 0),
  CONSTRAINT CK_identidades_sujeto CHECK (LEN(TRIM(sujeto)) > 0)
 );
END;
GO
IF OBJECT_ID(N'app.oidc_intentos',N'U') IS NULL
BEGIN
 CREATE TABLE app.oidc_intentos (
  id int IDENTITY(1,1) NOT NULL PRIMARY KEY,
  state_hash nvarchar(64) NOT NULL,
  browser_hash nvarchar(64) NOT NULL,
  nonce nvarchar(255) NOT NULL,
  code_verifier nvarchar(255) NOT NULL,
  expira_en datetime2 NOT NULL,
  usado bit NOT NULL CONSTRAINT DF_oidc_intentos_usado DEFAULT (0),
  creado_en datetime2 NOT NULL CONSTRAINT DF_oidc_intentos_creado DEFAULT (SYSUTCDATETIME()),
  CONSTRAINT UQ_oidc_intentos_state UNIQUE (state_hash)
 );
END;
GO
IF OBJECT_ID(N'app.oidc_intercambios',N'U') IS NULL
BEGIN
 CREATE TABLE app.oidc_intercambios (
  id int IDENTITY(1,1) NOT NULL PRIMARY KEY,
  token_hash nvarchar(64) NOT NULL,
  usuario_id int NOT NULL,
  expira_en datetime2 NOT NULL,
  usado bit NOT NULL CONSTRAINT DF_oidc_intercambios_usado DEFAULT (0),
  creado_en datetime2 NOT NULL CONSTRAINT DF_oidc_intercambios_creado DEFAULT (SYSUTCDATETIME()),
  CONSTRAINT UQ_oidc_intercambios_token UNIQUE (token_hash),
  CONSTRAINT FK_oidc_intercambios_usuario FOREIGN KEY (usuario_id) REFERENCES app.usuarios(id) ON DELETE CASCADE
 );
END;
GO
CREATE OR ALTER PROCEDURE app.auth_usuario_por_email @email nvarchar(254)
AS
BEGIN
 SET NOCOUNT ON;
 DECLARE @uid int = (SELECT id FROM app.usuarios WHERE email=@email);
 SELECT id,email,nombre,activo,password_hash FROM app.usuarios WHERE id=@uid;
 SELECT r.id AS rol_id,r.nombre AS rol_nombre,p.clave AS privilegio
 FROM app.usuario_roles ur
 JOIN app.roles r ON r.id=ur.rol_id AND r.activo=1
 LEFT JOIN app.rol_privilegios rp ON rp.rol_id=r.id
 LEFT JOIN app.privilegios p ON p.id=rp.privilegio_id
 WHERE ur.usuario_id=@uid
 ORDER BY r.id,p.clave;
END;
GO
CREATE OR ALTER PROCEDURE app.auth_identidad_externa
 @emisor nvarchar(500), @sujeto nvarchar(255)
AS
BEGIN
 SET NOCOUNT ON;
 DECLARE @uid int = (
  SELECT u.id FROM app.usuarios u
  JOIN app.identidades_externas i ON i.usuario_id=u.id
  WHERE i.emisor=@emisor COLLATE Latin1_General_100_BIN2
   AND i.sujeto=@sujeto COLLATE Latin1_General_100_BIN2
   AND i.activo=1 AND u.activo=1
 );
 SELECT id,email,nombre,activo FROM app.usuarios WHERE id=@uid;
 SELECT r.id AS rol_id,r.nombre AS rol_nombre,p.clave AS privilegio
 FROM app.usuario_roles ur
 JOIN app.roles r ON r.id=ur.rol_id AND r.activo=1
 LEFT JOIN app.rol_privilegios rp ON rp.rol_id=r.id
 LEFT JOIN app.privilegios p ON p.id=rp.privilegio_id
 WHERE ur.usuario_id=@uid
 ORDER BY r.id,p.clave;
END;
GO
CREATE OR ALTER PROCEDURE app.auth_roles_usuario @usuario_id int
AS
BEGIN
 SET NOCOUNT ON;
 SELECT r.id AS rol_id,r.nombre AS rol_nombre,p.clave AS privilegio
 FROM app.usuarios u
 JOIN app.usuario_roles ur ON ur.usuario_id=u.id
 JOIN app.roles r ON r.id=ur.rol_id AND r.activo=1
 LEFT JOIN app.rol_privilegios rp ON rp.rol_id=r.id
 LEFT JOIN app.privilegios p ON p.id=rp.privilegio_id
 WHERE u.id=@usuario_id AND u.activo=1
 ORDER BY r.id,p.clave;
END;
GO
CREATE OR ALTER PROCEDURE app.auth_oidc_iniciar
 @state_hash nvarchar(64), @browser_hash nvarchar(64), @nonce nvarchar(255),
 @code_verifier nvarchar(255), @expira_en datetime2,
 @ok int OUTPUT, @err int OUTPUT, @msg nvarchar(500) OUTPUT
AS
BEGIN
 SET NOCOUNT ON;
 SELECT @ok=0,@err=1,@msg=N'No se pudo iniciar OIDC';
 BEGIN TRY
  DELETE FROM app.oidc_intentos WHERE expira_en < DATEADD(minute,-10,SYSUTCDATETIME());
  INSERT INTO app.oidc_intentos(state_hash,browser_hash,nonce,code_verifier,expira_en)
  VALUES (@state_hash,@browser_hash,@nonce,@code_verifier,@expira_en);
  SELECT @ok=1,@err=0,@msg=N'OK';
 END TRY
 BEGIN CATCH
  SELECT @ok=0,@err=1,@msg=N'No se pudo iniciar OIDC';
 END CATCH;
END;
GO
CREATE OR ALTER PROCEDURE app.auth_oidc_consumir
 @state_hash nvarchar(64), @browser_hash nvarchar(64), @ahora datetime2
AS
BEGIN
 SET NOCOUNT ON;
 DECLARE @row TABLE (nonce nvarchar(255), code_verifier nvarchar(255));
 UPDATE app.oidc_intentos SET usado=1
 OUTPUT inserted.nonce,inserted.code_verifier INTO @row
 WHERE state_hash=@state_hash AND browser_hash=@browser_hash
  AND usado=0 AND expira_en>@ahora;
 SELECT nonce,code_verifier FROM @row;
END;
GO
CREATE OR ALTER PROCEDURE app.auth_oidc_crear_intercambio
 @token_hash nvarchar(64), @usuario_id int, @expira_en datetime2,
 @ok int OUTPUT, @err int OUTPUT, @msg nvarchar(500) OUTPUT
AS
BEGIN
 SET NOCOUNT ON;
 SELECT @ok=0,@err=1,@msg=N'No se pudo crear el intercambio';
 BEGIN TRY
  IF NOT EXISTS (
   SELECT 1 FROM app.usuarios u
   JOIN app.usuario_roles ur ON ur.usuario_id=u.id
   JOIN app.roles r ON r.id=ur.rol_id AND r.activo=1
   WHERE u.id=@usuario_id AND u.activo=1
  )
  BEGIN
   SELECT @ok=0,@err=1,@msg=N'Usuario no habilitado';
   RETURN;
  END;
  DELETE FROM app.oidc_intercambios WHERE expira_en < DATEADD(minute,-10,SYSUTCDATETIME());
  INSERT INTO app.oidc_intercambios(token_hash,usuario_id,expira_en)
  VALUES (@token_hash,@usuario_id,@expira_en);
  SELECT @ok=1,@err=0,@msg=N'OK';
 END TRY
 BEGIN CATCH
  SELECT @ok=0,@err=1,@msg=N'No se pudo crear el intercambio';
 END CATCH;
END;
GO
CREATE OR ALTER PROCEDURE app.auth_oidc_consumir_intercambio
 @token_hash nvarchar(64), @ahora datetime2
AS
BEGIN
 SET NOCOUNT ON;
 DECLARE @row TABLE (usuario_id int);
 UPDATE app.oidc_intercambios SET usado=1
 OUTPUT inserted.usuario_id INTO @row
 WHERE token_hash=@token_hash AND usado=0 AND expira_en>@ahora;
 SELECT usuario_id FROM @row;
END;
GO
CREATE OR ALTER PROCEDURE app.ops_restablecer_password
 @email nvarchar(254), @password_hash nvarchar(255),
 @ok int OUTPUT, @err int OUTPUT, @msg nvarchar(500) OUTPUT,
 @usuario_id int OUTPUT
AS
BEGIN
 SET NOCOUNT ON;
 SELECT @ok=0,@err=1,@msg=N'Usuario inexistente',@usuario_id=NULL;
 UPDATE app.usuarios
 SET password_hash=@password_hash, actualizado_en=SYSUTCDATETIME()
 WHERE email=@email;
 IF @@ROWCOUNT = 0
 BEGIN
  SELECT @ok=0,@err=1,@msg=N'Usuario inexistente',@usuario_id=NULL;
  RETURN;
 END;
 SELECT @usuario_id=id FROM app.usuarios WHERE email=@email;
 SELECT @ok=1,@err=0,@msg=N'OK';
END;
GO
