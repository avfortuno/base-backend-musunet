IF OBJECT_ID(N'app.eventos',N'U') IS NULL
CREATE TABLE app.eventos (
 id int IDENTITY PRIMARY KEY, fecha datetime2 DEFAULT SYSUTCDATETIME(),
 detalle nvarchar(500) NOT NULL
);
GO
CREATE OR ALTER PROCEDURE app.log_insertar
 @detalle nvarchar(500), @ok int OUTPUT, @err int OUTPUT,
 @msg nvarchar(500) OUTPUT, @log_id int OUTPUT
AS
BEGIN
 SET NOCOUNT ON;
 INSERT INTO app.eventos(detalle) VALUES (@detalle);
 SELECT @log_id=CONVERT(int,SCOPE_IDENTITY()), @ok=1,@err=0,@msg=N'OK';
END;
GO
