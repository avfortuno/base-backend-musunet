import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import sql from 'mssql'
import { DatabaseConnection } from '../src/util/db.ts'
import { hashPassword } from '../src/auth/password.ts'
import { ADMIN_PRIVILEGES } from '../scripts/lib/admin-privileges.mjs'
test(
  'SQL Server real con rollback',
  { skip: process.env.SQL_TEST !== '1' },
  async () => {
    const { connection, config } = await import('../src/config.ts')
    assert.equal(config.NODE_ENV, 'test')
    const pool = await new sql.ConnectionPool(connection).connect()
    try {
      const tx = pool.transaction()
      await tx.begin()
      try {
        const session = new DatabaseConnection(
          pool,
          {
            'app.items': {
              nombre: { type: sql.NVarChar(120) },
              id: { type: sql.Int },
            },
          },
          tx,
        )
        const db = session.readSets.bind(session)
        const tag = randomUUID()
        const [[row]] = await db('app.items_crear', { nombre: 'Árbol ' + tag })
        const page = {
          filter: 'arbol ' + tag,
          pageIndex: 0,
          pageSize: 1,
          sortColumn: 'id',
          sortDirection: 'asc',
        }
        const [rows, [summary]] = await db('app.items_listar', page)
        assert.equal(rows[0].id, row.id)
        assert.equal(summary.totalRows, 1)
        assert.deepEqual(
          await db('app.items_listar', { ...page, pageIndex: 1 }),
          [[], [{ totalRows: 1 }]],
        )
        const logged = await session.executeLogInsertSP('app.log_insertar', {
          detalle: tag,
        })
        assert.ok(logged.result.output.log_id > 0)
        const changed = await session.executeNonReaderSP(
          'app.items_renombrar',
          { id: row.id, nombre: 'Temporal' },
        )
        assert.deepEqual(changed.result.outBinds, [1, 0, 'OK'])
        await session.executeInsert('app.items', { nombre: tag })
        await session.executeBulkInsert('app.items', ['nombre'], [[tag], [tag]])
        const deleted = await session.executeDeleteRecords(
          'app.items',
          'nombre',
          tag,
        )
        assert.equal(deleted.data.rowsAffected, 3)
        await db('app.items_actualizar', { id: row.id, nombre: 'B' })
        assert.equal(
          (await db('app.items_obtener', { id: row.id }))[0][0].nombre,
          'B',
        )
        await db('app.items_eliminar', { id: row.id })
        assert.equal(
          (await db('app.items_obtener', { id: row.id }))[0].length,
          0,
        )
      } finally {
        await tx.rollback()
      }
    } finally {
      await pool.close()
    }
  },
)
test(
  'SQL Server auth, admin y auditoría con rollback',
  { skip: process.env.SQL_TEST !== '1' },
  async () => {
    const { connection } = await import('../src/config.ts')
    const pool = await new sql.ConnectionPool(connection).connect()
    try {
      const tx = pool.transaction()
      await tx.begin()
      try {
        const db = new DatabaseConnection(pool, {}, tx)
        const suffix = randomUUID().slice(0, 8)
        const email = 'sintetico_' + suffix + '@ejemplo.cl'
        const hash = await hashPassword('ClaveSintetica123')
        const bootstrap = await db.executeNonReaderSP(
          'app.ops_bootstrap_admin',
          {
            email,
            nombre: 'Sintético',
            password_hash: hash,
            rol_nombre: 'admin_sintetico_' + suffix,
            privilegios_json: JSON.stringify(ADMIN_PRIVILEGES),
            auth_mode: 'local',
            oidc_issuer: { type: sql.NVarChar(500), val: null },
            oidc_emisor: { type: sql.NVarChar(500), val: null },
            oidc_sujeto: { type: sql.NVarChar(255), val: null },
          },
          {
            ok: sql.Int,
            err: sql.Int,
            msg: sql.NVarChar(500),
            usuario_id: sql.Int,
            rol_id: sql.Int,
          },
        )
        assert.equal(bootstrap.status, 200, bootstrap.msg)
        const userId = Number(bootstrap.result.output.usuario_id)
        const roleId = Number(bootstrap.result.output.rol_id)
        const role = await db.executeNonReaderSP(
          'app.admin_rol_crear',
          {
            nombre: 'sintetico_' + suffix,
            activo: true,
            es_admin: false,
            privilegios_json: JSON.stringify(['POST /api/admin/usuarios/table']),
            actor_id: userId,
            rol_id: roleId,
            auth_mode: 'local',
            oidc_issuer: { type: sql.NVarChar(500), val: null },
          },
          {
            ok: sql.Int,
            err: sql.Int,
            msg: sql.NVarChar(500),
            id: sql.Int,
          },
        )
        assert.equal(role.status, 200, role.msg)
        const newRoleId = Number(role.result.output.id)
        const user = await db.executeNonReaderSP(
          'app.admin_usuario_crear',
          {
            email: 'sintetico2_' + suffix + '@ejemplo.cl',
            nombre: 'Sintético 2',
            password_hash: hash,
            activo: true,
            roles_json: JSON.stringify([newRoleId]),
            actor_id: userId,
            rol_id: roleId,
            auth_mode: 'local',
            oidc_issuer: { type: sql.NVarChar(500), val: null },
          },
          {
            ok: sql.Int,
            err: sql.Int,
            msg: sql.NVarChar(500),
            id: sql.Int,
          },
        )
        assert.equal(user.status, 200, user.msg)
        const secondId = Number(user.result.output.id)
        const audit = await db.executeNonReaderSP('app.auditoria_registrar', {
          actor_id: { type: sql.Int, val: userId },
          rol_id: { type: sql.Int, val: roleId },
          accion: 'test.sql',
          resultado: 'ok',
          referencia: { type: sql.NVarChar(100), val: String(secondId) },
        })
        assert.equal(audit.status, 200, audit.msg)
        const loginSets = await db.readSets('app.auth_usuario_por_email', {
          email: 'sintetico2_' + suffix + '@ejemplo.cl',
        })
        assert.equal(loginSets[0][0].email, 'sintetico2_' + suffix + '@ejemplo.cl')
        assert.equal(loginSets[1][0].privilegio, 'POST /api/admin/usuarios/table')
        const auditRows = await tx
          .request()
          .input('ref', sql.NVarChar(100), String(secondId))
          .query(
            "SELECT COUNT(*) AS n FROM app.auditoria WHERE referencia=@ref AND accion=N'test.sql'",
          )
        assert.equal(auditRows.recordset[0].n, 1)
        const duplicate = await db.executeNonReaderSP(
          'app.admin_usuario_crear',
          {
            email: 'sintetico2_' + suffix + '@ejemplo.cl',
            nombre: 'Sintético 2',
            password_hash: hash,
            activo: true,
            roles_json: '[]',
            actor_id: userId,
            rol_id: roleId,
            auth_mode: 'local',
            oidc_issuer: { type: sql.NVarChar(500), val: null },
          },
          {
            ok: sql.Int,
            err: sql.Int,
            msg: sql.NVarChar(500),
            id: sql.Int,
          },
        )
        assert.equal(duplicate.status, 422)
      } finally {
        await tx.rollback()
      }
    } finally {
      await pool.close()
    }
  },
)
test(
  'SQL Server C2 recuperación completa, emisor confiable y concurrencia real',
  { skip: process.env.SQL_TEST !== '1' },
  async () => {
    const { connection } = await import('../src/config.ts')
    const pool = await new sql.ConnectionPool(connection).connect()
    const poolB = await new sql.ConnectionPool(connection).connect()
    const suffix = randomUUID().slice(0, 8)
    const email1 = 'rec1_' + suffix + '@ejemplo.cl'
    const email2 = 'rec2_' + suffix + '@ejemplo.cl'
    const roleName = 'admin_rec_' + suffix
    const hash = await hashPassword('ClaveSintetica123')
    let user1 = null
    let user2 = null
    let roleId = null
    const outputs = {
      ok: sql.Int,
      err: sql.Int,
      msg: sql.NVarChar(500),
      usuario_id: sql.Int,
      rol_id: sql.Int,
    }
    const common = (userId, actionRoleId) => ({
      actor_id: userId,
      rol_id: actionRoleId,
      auth_mode: 'local',
      oidc_issuer: { type: sql.NVarChar(500), val: null },
    })
    const bootstrap = {
      nombre: 'Rec',
      password_hash: hash,
      rol_nombre: roleName,
      privilegios_json: JSON.stringify(ADMIN_PRIVILEGES),
      auth_mode: 'local',
      oidc_issuer: { type: sql.NVarChar(500), val: null },
      oidc_emisor: { type: sql.NVarChar(500), val: null },
      oidc_sujeto: { type: sql.NVarChar(255), val: null },
    }
    try {
      const setup = pool.transaction()
      await setup.begin()
      try {
        const db = new DatabaseConnection(pool, {}, setup)
        const boot = await db.executeNonReaderSP(
          'app.ops_bootstrap_admin',
          { ...bootstrap, email: email1 },
          outputs,
        )
        assert.equal(boot.status, 200, boot.msg)
        user1 = Number(boot.result.output.usuario_id)
        roleId = Number(boot.result.output.rol_id)
        await setup.commit()
      } catch (error) {
        try {
          await setup.rollback()
        } catch {}
        throw error
      }
      for (const privileges of [
        ['POST /api/admin/usuarios/table'],
        ADMIN_PRIVILEGES.slice(0, -1),
      ]) {
        const tx = pool.transaction()
        await tx.begin()
        try {
          const db = new DatabaseConnection(pool, {}, tx)
          const rejected = await db.executeNonReaderSP(
            'app.admin_rol_actualizar',
            {
              id: roleId,
              nombre: roleName,
              activo: true,
              es_admin: true,
              privilegios_json: JSON.stringify(privileges),
              ...common(user1, roleId),
            },
          )
          assert.equal(rejected.status, 422)
          assert.equal(
            rejected.msg,
            'Debe quedar al menos un administrador efectivo activo',
          )
          await tx.rollback()
        } catch (error) {
          try {
            await tx.rollback()
          } catch {}
          throw error
        }
      }
      const count = await pool
        .request()
        .input('id', sql.Int, roleId)
        .query(
          'SELECT COUNT(DISTINCT p.clave) AS n FROM app.rol_privilegios rp JOIN app.privilegios p ON p.id=rp.privilegio_id WHERE rp.rol_id=@id',
        )
      assert.equal(count.recordset[0].n, ADMIN_PRIVILEGES.length)
      const trustedIssuer = 'https://trusted-' + suffix + '.example'
      const otherIssuer = 'https://other-' + suffix + '.example'
      await pool
        .request()
        .input('u', sql.Int, user1)
        .input('e', sql.NVarChar(500), otherIssuer)
        .input('s', sql.NVarChar(255), 'sub-other')
        .query(
          'INSERT INTO app.identidades_externas(usuario_id,emisor,sujeto,activo) VALUES (@u,@e,@s,1)',
        )
      const beforeTrusted = await pool
        .request()
        .input('iss', sql.NVarChar(500), trustedIssuer)
        .query("SELECT app.fn_admin_efectivo_existe(N'oidc',@iss) AS ok")
      assert.equal(Boolean(beforeTrusted.recordset[0].ok), false)
      await pool
        .request()
        .input('u', sql.Int, user1)
        .input('e', sql.NVarChar(500), trustedIssuer)
        .input('s', sql.NVarChar(255), 'sub-trusted')
        .query(
          'INSERT INTO app.identidades_externas(usuario_id,emisor,sujeto,activo) VALUES (@u,@e,@s,1)',
        )
      const afterTrusted = await pool
        .request()
        .input('iss', sql.NVarChar(500), trustedIssuer)
        .query("SELECT app.fn_admin_efectivo_existe(N'oidc',@iss) AS ok")
      assert.ok(Boolean(afterTrusted.recordset[0].ok))
      const setup2 = pool.transaction()
      await setup2.begin()
      try {
        const db = new DatabaseConnection(pool, {}, setup2)
        const boot2 = await db.executeNonReaderSP(
          'app.ops_bootstrap_admin',
          { ...bootstrap, email: email2, nombre: 'Rec2' },
          outputs,
        )
        assert.equal(boot2.status, 200, boot2.msg)
        user2 = Number(boot2.result.output.usuario_id)
        await setup2.commit()
      } catch (error) {
        try {
          await setup2.rollback()
        } catch {}
        throw error
      }
      const txA = pool.transaction()
      const txB = poolB.transaction()
      let txAOpen = false
      let txBOpen = false
      try {
        await txA.begin()
        txAOpen = true
        const dbA = new DatabaseConnection(pool, {}, txA)
        const first = await dbA.executeNonReaderSP(
          'app.admin_usuario_actualizar',
          {
            id: user2,
            email: email2,
            nombre: 'Rec2',
            activo: false,
            ...common(user1, roleId),
          },
        )
        assert.equal(first.status, 200, first.msg)
        await txB.begin()
        txBOpen = true
        const dbB = new DatabaseConnection(poolB, {}, txB)
        const secondPromise = dbB.executeNonReaderSP(
          'app.admin_usuario_actualizar',
          {
            id: user1,
            email: email1,
            nombre: 'Rec',
            activo: false,
            ...common(user2, roleId),
          },
        )
        secondPromise.catch(() => {})
        await new Promise((resolve) => setTimeout(resolve, 250))
        await txA.commit()
        txAOpen = false
        const second = await secondPromise
        assert.equal(second.status, 422)
        await txB.rollback()
        txBOpen = false
      } finally {
        if (txBOpen) {
          try {
            await txB.rollback()
          } catch {}
        }
        if (txAOpen) {
          try {
            await txA.rollback()
          } catch {}
        }
      }
      const active = await pool
        .request()
        .input('role', sql.Int, roleId)
        .query(
          'SELECT COUNT(DISTINCT u.id) AS n FROM app.usuarios u JOIN app.usuario_roles ur ON ur.usuario_id=u.id JOIN app.roles r ON r.id=ur.rol_id WHERE u.activo=1 AND r.activo=1 AND r.es_admin=1 AND r.id=@role',
        )
      assert.equal(active.recordset[0].n, 1)
    } finally {
      try {
        await pool
          .request()
          .input('u1', sql.Int, user1 ?? 0)
          .input('u2', sql.Int, user2 ?? 0)
          .query('DELETE FROM app.usuarios WHERE id=@u1 OR id=@u2')
      } catch {}
      try {
        if (roleId)
          await pool
            .request()
            .input('r', sql.Int, roleId)
            .query('DELETE FROM app.roles WHERE id=@r')
      } catch {}
      try {
        await poolB.close()
      } catch {}
      try {
        await pool.close()
      } catch {}
    }
  },
)
