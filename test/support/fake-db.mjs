import { ADMIN_PRIVILEGES } from '../../scripts/lib/admin-privileges.mjs'
const FULL_ADMIN_PRIVILEGES = new Set(ADMIN_PRIVILEGES)
function value(input) {
  if (
    input &&
    typeof input === 'object' &&
    'type' in input &&
    'val' in input
  )
    return input.val
  return input
}
function params(input = {}) {
  return Object.fromEntries(
    Object.entries(input).map(([key, entry]) => [key, value(entry)]),
  )
}
function createState(seed = {}) {
  return {
    users: [],
    roles: [],
    identities: [],
    userRoles: [],
    oidcAttempts: [],
    oidcExchanges: [],
    audit: [],
    items: [],
    nextId: { users: 1, roles: 1, identities: 1, items: 1 },
    ...seed,
  }
}
function paged(rows, p, fields, filter) {
  const query = String(p.filter ?? '').toLowerCase()
  let result = rows.filter((row) => {
    if (!query) return true
    return fields.some((field) =>
      String(row[field] ?? '').toLowerCase().includes(query),
    )
  })
  const column = String(p.sortColumn ?? 'id')
  const direction = p.sortDirection === 'desc' ? -1 : 1
  result = [...result].sort((a, b) => {
    const x = a[column]
    const y = b[column]
    if (typeof x === 'number' && typeof y === 'number')
      return (x - y) * direction
    return String(x ?? '').localeCompare(String(y ?? '')) * direction
  })
  const totalRows = result.length
  const start = Number(p.pageIndex ?? 0) * Number(p.pageSize ?? 10)
  const size = Number(p.pageSize ?? 10)
  return [result.slice(start, start + size), [{ totalRows }]]
}
export class FakeDb {
  constructor(seed = {}, options = {}) {
    this.data = createState(seed)
    this.trace = []
    this.fail = { ...(options.fail ?? {}) }
    this.inTransaction = false
    this.queue = Promise.resolve()
  }
  actorPrivileges(rolId) {
    const role = this.data.roles.find(
      (r) => r.id === Number(rolId) && r.activo,
    )
    return new Set(role?.privilegios ?? [])
  }
  userPrivileges(userId) {
    const privileges = new Set()
    for (const assignment of this.data.userRoles) {
      if (assignment.usuario_id !== Number(userId)) continue
      const role = this.data.roles.find((r) => r.id === assignment.rol_id)
      for (const privilege of role?.privilegios ?? []) privileges.add(privilege)
    }
    return privileges
  }
  isSubset(required, available) {
    for (const privilege of required)
      if (!available.has(privilege)) return false
    return true
  }
  hasTrustedIdentity(userId, mode, issuer) {
    if (mode !== 'oidc') return true
    return this.data.identities.some(
      (identity) =>
        identity.usuario_id === Number(userId) &&
        identity.activo &&
        identity.emisor === issuer,
    )
  }
  isActorAuthorized(actorId, rolId, mode, issuer) {
    const user = this.data.users.find(
      (u) => u.id === Number(actorId) && u.activo,
    )
    if (!user) return false
    const assigned = this.data.userRoles.some(
      (ur) => ur.usuario_id === user.id && ur.rol_id === Number(rolId),
    )
    if (!assigned) return false
    const role = this.data.roles.find(
      (r) => r.id === Number(rolId) && r.activo && r.esAdmin,
    )
    if (!role) return false
    if (!(role.privilegios ?? []).some((p) => p.includes('/api/admin/')))
      return false
    return this.hasTrustedIdentity(user.id, mode, issuer)
  }
  isRecoveryAdmin(userId, mode, issuer = null) {
    const user = this.data.users.find(
      (u) => u.id === Number(userId) && u.activo,
    )
    if (!user) return false
    const hasFullRole = this.data.userRoles.some((ur) => {
      if (ur.usuario_id !== user.id) return false
      const role = this.data.roles.find((r) => r.id === ur.rol_id)
      if (!role?.activo || !role?.esAdmin) return false
      return ADMIN_PRIVILEGES.every((privilege) =>
        (role.privilegios ?? []).includes(privilege),
      )
    })
    if (!hasFullRole) return false
    return this.hasTrustedIdentity(user.id, mode, issuer)
  }
  isEffectiveAdmin(userId, mode, issuer = null) {
    return this.isRecoveryAdmin(userId, mode, issuer)
  }
  hasEffectiveAdmin(mode, issuer = null) {
    return this.data.users.some((user) =>
      this.isRecoveryAdmin(user.id, mode, issuer),
    )
  }
  roleSubset(rolId, actorRolId) {
    const role = this.data.roles.find((r) => r.id === Number(rolId))
    if (!role) return false
    return this.isSubset(
      role.privilegios ?? [],
      this.actorPrivileges(actorRolId),
    )
  }
  userSubset(userId, actorRolId) {
    return this.isSubset(
      this.userPrivileges(userId),
      this.actorPrivileges(actorRolId),
    )
  }
  privilegesSubset(json, actorRolId) {
    const privileges = JSON.parse(json ?? '[]')
    return this.isSubset(privileges, this.actorPrivileges(actorRolId))
  }
  rolesSubset(json, actorRolId) {
    const ids = JSON.parse(json ?? '[]')
    for (const id of ids) {
      const role = this.data.roles.find((r) => r.id === Number(id))
      if (!role?.activo) return false
      if (!this.isSubset(role.privilegios ?? [], this.actorPrivileges(actorRolId)))
        return false
    }
    return true
  }
  effectiveAdminFailure(p) {
    if (
      !this.isActorAuthorized(
        p.actor_id,
        p.rol_id,
        p.auth_mode,
        p.oidc_issuer,
      )
    )
      return { ok: false, msg: 'Autoridad insuficiente' }
    return null
  }
  survivalFailure(p) {
    if (!this.hasEffectiveAdmin(p.auth_mode, p.oidc_issuer))
      return {
        ok: false,
        msg: 'Debe quedar al menos un administrador efectivo activo',
      }
    return null
  }
  async readSets(sp, input = {}) {
    const p = params(input)
    this.trace.push(['read', sp, p])
    switch (sp) {
      case 'app.auth_usuario_por_email': {
        const user = this.data.users.find((u) => u.email === p.email)
        if (!user) return [[], []]
        return [[{ ...user }], this.roleRows(user.id)]
      }
      case 'app.auth_identidad_externa': {
        const identity = this.data.identities.find(
          (item) =>
            item.emisor === p.emisor &&
            item.sujeto === p.sujeto &&
            item.activo,
        )
        const user = identity
          ? this.data.users.find((u) => u.id === identity.usuario_id && u.activo)
          : undefined
        if (!user) return [[], []]
        return [[{ ...user }], this.roleRows(user.id)]
      }
      case 'app.auth_roles_usuario': {
        const user = this.data.users.find(
          (u) => u.id === Number(p.usuario_id) && u.activo,
        )
        return [user ? this.roleRows(user.id) : []]
      }
      case 'app.auth_oidc_consumir': {
        const now = new Date(p.ahora).getTime()
        const attempt = this.data.oidcAttempts.find(
          (item) =>
            item.state_hash === p.state_hash &&
            item.browser_hash === p.browser_hash &&
            !item.usado &&
            new Date(item.expira_en).getTime() > now,
        )
        if (!attempt) return [[]]
        attempt.usado = true
        return [[{ nonce: attempt.nonce, code_verifier: attempt.code_verifier }]]
      }
      case 'app.auth_oidc_consumir_intercambio': {
        const now = new Date(p.ahora).getTime()
        const exchange = this.data.oidcExchanges.find(
          (item) =>
            item.token_hash === p.token_hash &&
            !item.usado &&
            new Date(item.expira_en).getTime() > now,
        )
        if (!exchange) return [[]]
        exchange.usado = true
        return [[{ usuario_id: exchange.usuario_id }]]
      }
      case 'app.admin_usuarios_listar':
        return paged(
          this.data.users.map((u) => ({
            id: u.id,
            email: u.email,
            nombre: u.nombre,
            activo: u.activo,
          })),
          p,
          ['id', 'email', 'nombre', 'activo'],
        )
      case 'app.admin_usuarios_obtener': {
        const user = this.data.users.find((u) => u.id === Number(p.id))
        if (!user) return [[], [], []]
        const roles = this.data.userRoles
          .filter((ur) => ur.usuario_id === user.id)
          .map((ur) => this.data.roles.find((r) => r.id === ur.rol_id))
          .filter(Boolean)
          .map((r) => ({ id: r.id, nombre: r.nombre, activo: r.activo }))
        const identities = this.data.identities
          .filter((item) => item.usuario_id === user.id)
          .map((item) => ({
            id: item.id,
            emisor: item.emisor,
            sujeto: item.sujeto,
            activo: item.activo,
          }))
        return [
          [{ id: user.id, email: user.email, nombre: user.nombre, activo: user.activo }],
          roles,
          identities,
        ]
      }
      case 'app.admin_roles_listar':
        return paged(
          this.data.roles.map((r) => ({
            id: r.id,
            nombre: r.nombre,
            activo: r.activo,
            esAdmin: r.esAdmin,
          })),
          p,
          ['id', 'nombre', 'activo', 'esAdmin'],
        )
      case 'app.admin_roles_obtener': {
        const role = this.data.roles.find((r) => r.id === Number(p.id))
        if (!role) return [[], []]
        return [
          [{ id: role.id, nombre: role.nombre, activo: role.activo, esAdmin: role.esAdmin }],
          (role.privilegios ?? []).map((clave) => ({ clave })),
        ]
      }
      case 'app.admin_identidades_listar':
        return paged(
          this.data.identities.map((item) => ({
            id: item.id,
            usuarioId: item.usuario_id,
            emisor: item.emisor,
            sujeto: item.sujeto,
            activo: item.activo,
          })),
          p,
          ['id', 'usuarioId', 'emisor', 'sujeto', 'activo'],
        )
      case 'app.admin_identidades_obtener': {
        const item = this.data.identities.find((i) => i.id === Number(p.id))
        return [
          item
            ? [
                {
                  id: item.id,
                  usuarioId: item.usuario_id,
                  emisor: item.emisor,
                  sujeto: item.sujeto,
                  activo: item.activo,
                },
              ]
            : [],
        ]
      }
      case 'app.items_listar': {
        const pageIndex = Number(p.pageIndex ?? 0)
        const pageSize = Number(p.pageSize ?? 10)
        const query = String(p.filter ?? '').toLowerCase()
        const filtered = query
          ? this.data.items.filter((item) =>
              String(item.id + ' ' + item.nombre)
                .toLowerCase()
                .includes(query),
            )
          : this.data.items
        return [
          filtered.slice(pageIndex * pageSize, pageIndex * pageSize + pageSize),
          [{ totalRows: filtered.length }],
        ]
      }
      case 'app.items_crear': {
        const id = this.data.nextId.items++
        const item = { id, nombre: p.nombre }
        this.data.items.push(item)
        return [[{ ...item }]]
      }
      case 'app.items_obtener':
        return [
          this.data.items
            .filter((item) => item.id === Number(p.id))
            .map((item) => ({ ...item })),
        ]
      case 'app.items_actualizar': {
        const item = this.data.items.find((row) => row.id === Number(p.id))
        if (!item) return [[]]
        item.nombre = p.nombre
        return [[{ ...item }]]
      }
      case 'app.items_eliminar': {
        const item = this.data.items.find((row) => row.id === Number(p.id))
        if (!item) return [[]]
        this.data.items = this.data.items.filter((row) => row.id !== item.id)
        return [[{ ...item }]]
      }
      default:
        throw Error('SP lector no simulado: ' + sp)
    }
  }
  roleRows(userId) {
    const rows = []
    const assignments = this.data.userRoles.filter(
      (ur) => ur.usuario_id === userId,
    )
    for (const assignment of assignments) {
      const role = this.data.roles.find((r) => r.id === assignment.rol_id)
      if (!role || !role.activo) continue
      const privileges = role.privilegios ?? []
      if (!privileges.length)
        rows.push({ rol_id: role.id, rol_nombre: role.nombre, privilegio: null })
      else
        for (const privilegio of privileges)
          rows.push({
            rol_id: role.id,
            rol_nombre: role.nombre,
            privilegio,
          })
    }
    return rows.sort(
      (a, b) =>
        a.rol_id - b.rol_id ||
        String(a.privilegio ?? '').localeCompare(String(b.privilegio ?? '')),
    )
  }
  isActiveAdmin(userId) {
    const user = this.data.users.find((u) => u.id === userId)
    if (!user?.activo) return false
    return this.data.userRoles.some((ur) => {
      if (ur.usuario_id !== userId) return false
      const role = this.data.roles.find((r) => r.id === ur.rol_id)
      return role?.activo && role?.esAdmin
    })
  }
  otherActiveAdmin(excludeUserId) {
    return this.data.users.some(
      (user) =>
        user.id !== excludeUserId && this.isActiveAdmin(user.id),
    )
  }
  otherAdminRole(roleId) {
    return this.data.users.some((user) => {
      if (!user.activo) return false
      return this.data.userRoles.some((ur) => {
        if (ur.usuario_id !== user.id || ur.rol_id === roleId) return false
        const role = this.data.roles.find((r) => r.id === ur.rol_id)
        return role?.activo && role?.esAdmin
      })
    })
  }
  async executeNonReaderSP(sp, input = {}, outputs) {
    const p = params(input)
    this.trace.push(['execute', sp, p, this.inTransaction])
    if (this.fail[sp]) throw this.fail[sp]
    if (sp === 'app.auditoria_registrar') {
      this.data.audit.push({
        actor_id: p.actor_id ?? null,
        rol_id: p.rol_id ?? null,
        accion: p.accion,
        resultado: p.resultado,
        referencia: p.referencia ?? null,
        fecha: new Date(),
      })
      return this.writeResponse(true, 'OK', {})
    }
    const result = this.handleWrite(sp, p)
    return this.writeResponse(result.ok, result.msg ?? 'OK', result.output ?? {})
  }
  writeResponse(ok, msg, extra) {
    const output = {
      ok: ok ? 1 : 0,
      err: ok ? 0 : 1,
      msg,
      ...extra,
    }
    const status = ok ? 200 : 422
    return {
      status,
      ok: ok ? 1 : 0,
      err: ok ? 0 : 1,
      msg,
      data: [],
      result: {
        output,
        outBinds: [output.ok, output.err, output.msg],
        rowsAffected: [],
        returnValue: 0,
        recordsets: [],
      },
    }
  }
  handleWrite(sp, p) {
    if (this.fail[sp]) throw this.fail[sp]
    switch (sp) {
      case 'app.auth_oidc_iniciar': {
        const now = Date.now()
        this.data.oidcAttempts = this.data.oidcAttempts.filter(
          (item) => new Date(item.expira_en).getTime() >= now - 600000,
        )
        this.data.oidcAttempts.push({
          state_hash: p.state_hash,
          browser_hash: p.browser_hash,
          nonce: p.nonce,
          code_verifier: p.code_verifier,
          expira_en: p.expira_en,
          usado: false,
        })
        return { ok: true }
      }
      case 'app.auth_oidc_crear_intercambio': {
        const user = this.data.users.find(
          (u) => u.id === Number(p.usuario_id) && u.activo,
        )
        if (!user || !this.roleRows(user.id).length)
          return { ok: false, msg: 'Usuario no habilitado' }
        this.data.oidcExchanges.push({
          token_hash: p.token_hash,
          usuario_id: user.id,
          expira_en: p.expira_en,
          usado: false,
        })
        return { ok: true }
      }
      case 'app.ops_restablecer_password': {
        const user = this.data.users.find((u) => u.email === p.email)
        if (!user)
          return { ok: false, msg: 'Usuario inexistente', output: { usuario_id: null } }
        user.password_hash = p.password_hash
        return { ok: true, output: { usuario_id: user.id } }
      }
      case 'app.admin_usuario_crear': {
        const denied = this.effectiveAdminFailure(p)
        if (denied) return denied
        if (this.data.users.some((u) => u.email === p.email))
          return { ok: false, msg: 'Correo duplicado' }
        if (!this.rolesSubset(p.roles_json, p.rol_id))
          return { ok: false, msg: 'Rol inválido o fuera de tu autoridad' }
        const roles = JSON.parse(p.roles_json ?? '[]')
        const id = this.data.nextId.users++
        this.data.users.push({
          id,
          email: p.email,
          nombre: p.nombre,
          password_hash: p.password_hash,
          activo: Boolean(p.activo),
        })
        for (const rolId of new Set(roles))
          this.data.userRoles.push({ usuario_id: id, rol_id: rolId })
        const survival = this.survivalFailure(p)
        if (survival) return survival
        return { ok: true, output: { id } }
      }
      case 'app.admin_usuario_actualizar': {
        const denied = this.effectiveAdminFailure(p)
        if (denied) return denied
        const user = this.data.users.find((u) => u.id === p.id)
        if (!user) return { ok: false, msg: 'Usuario inexistente' }
        if (!this.userSubset(p.id, p.rol_id))
          return { ok: false, msg: 'Usuario con privilegios superiores' }
        if (this.data.users.some((u) => u.email === p.email && u.id !== p.id))
          return { ok: false, msg: 'Correo duplicado' }
        user.email = p.email
        user.nombre = p.nombre
        user.activo = Boolean(p.activo)
        const survival = this.survivalFailure(p)
        if (survival) return survival
        return { ok: true }
      }
      case 'app.admin_usuario_eliminar': {
        const denied = this.effectiveAdminFailure(p)
        if (denied) return denied
        const index = this.data.users.findIndex((u) => u.id === p.id)
        if (index < 0) return { ok: false, msg: 'Usuario inexistente' }
        if (!this.userSubset(p.id, p.rol_id))
          return { ok: false, msg: 'Usuario con privilegios superiores' }
        this.data.users.splice(index, 1)
        this.data.userRoles = this.data.userRoles.filter(
          (ur) => ur.usuario_id !== p.id,
        )
        this.data.identities = this.data.identities.filter(
          (i) => i.usuario_id !== p.id,
        )
        const survival = this.survivalFailure(p)
        if (survival) return survival
        return { ok: true }
      }
      case 'app.admin_usuario_asignar_roles': {
        const denied = this.effectiveAdminFailure(p)
        if (denied) return denied
        if (p.id === p.actor_id)
          return { ok: false, msg: 'No puedes modificar tus propios roles' }
        const user = this.data.users.find((u) => u.id === p.id)
        if (!user) return { ok: false, msg: 'Usuario inexistente' }
        if (!this.userSubset(p.id, p.rol_id))
          return { ok: false, msg: 'Usuario con privilegios superiores' }
        if (!this.rolesSubset(p.roles_json, p.rol_id))
          return { ok: false, msg: 'Rol inválido o fuera de tu autoridad' }
        const roles = JSON.parse(p.roles_json ?? '[]')
        this.data.userRoles = this.data.userRoles.filter(
          (ur) => ur.usuario_id !== p.id,
        )
        for (const rolId of new Set(roles))
          this.data.userRoles.push({ usuario_id: p.id, rol_id: rolId })
        const survival = this.survivalFailure(p)
        if (survival) return survival
        return { ok: true }
      }
      case 'app.admin_rol_crear': {
        const denied = this.effectiveAdminFailure(p)
        if (denied) return denied
        if (!this.privilegesSubset(p.privilegios_json, p.rol_id))
          return { ok: false, msg: 'Privilegio fuera de tu autoridad' }
        if (this.data.roles.some((r) => r.nombre === p.nombre))
          return { ok: false, msg: 'Rol duplicado' }
        const id = this.data.nextId.roles++
        const privilegios = [...new Set(JSON.parse(p.privilegios_json ?? '[]'))]
        this.data.roles.push({
          id,
          nombre: p.nombre,
          activo: Boolean(p.activo),
          esAdmin: Boolean(p.es_admin),
          privilegios,
        })
        const survival = this.survivalFailure(p)
        if (survival) return survival
        return { ok: true, output: { id } }
      }
      case 'app.admin_rol_actualizar': {
        const denied = this.effectiveAdminFailure(p)
        if (denied) return denied
        const role = this.data.roles.find((r) => r.id === p.id)
        if (!role) return { ok: false, msg: 'Rol inexistente' }
        if (!this.roleSubset(p.id, p.rol_id))
          return { ok: false, msg: 'Rol superior fuera de tu autoridad' }
        if (!this.privilegesSubset(p.privilegios_json, p.rol_id))
          return { ok: false, msg: 'Privilegio fuera de tu autoridad' }
        if (this.data.roles.some((r) => r.nombre === p.nombre && r.id !== p.id))
          return { ok: false, msg: 'Rol duplicado' }
        role.nombre = p.nombre
        role.activo = Boolean(p.activo)
        role.esAdmin = Boolean(p.es_admin)
        role.privilegios = [...new Set(JSON.parse(p.privilegios_json ?? '[]'))]
        const survival = this.survivalFailure(p)
        if (survival) return survival
        return { ok: true }
      }
      case 'app.admin_rol_eliminar': {
        const denied = this.effectiveAdminFailure(p)
        if (denied) return denied
        const role = this.data.roles.find((r) => r.id === p.id)
        if (!role) return { ok: false, msg: 'Rol inexistente' }
        if (!this.roleSubset(p.id, p.rol_id))
          return { ok: false, msg: 'Rol superior fuera de tu autoridad' }
        this.data.roles = this.data.roles.filter((r) => r.id !== p.id)
        this.data.userRoles = this.data.userRoles.filter(
          (ur) => ur.rol_id !== p.id,
        )
        const survival = this.survivalFailure(p)
        if (survival) return survival
        return { ok: true }
      }
      case 'app.admin_identidad_crear': {
        const denied = this.effectiveAdminFailure(p)
        if (denied) return denied
        if (!this.data.users.some((u) => u.id === p.usuario_id))
          return { ok: false, msg: 'Usuario inexistente' }
        if (!this.userSubset(p.usuario_id, p.rol_id))
          return { ok: false, msg: 'Usuario con privilegios superiores' }
        if (
          this.data.identities.some(
            (i) => i.emisor === p.emisor && i.sujeto === p.sujeto,
          )
        )
          return { ok: false, msg: 'Identidad duplicada' }
        const id = this.data.nextId.identities++
        this.data.identities.push({
          id,
          usuario_id: p.usuario_id,
          emisor: p.emisor,
          sujeto: p.sujeto,
          activo: Boolean(p.activo),
        })
        const survival = this.survivalFailure(p)
        if (survival) return survival
        return { ok: true, output: { id } }
      }
      case 'app.admin_identidad_actualizar': {
        const denied = this.effectiveAdminFailure(p)
        if (denied) return denied
        const identity = this.data.identities.find((i) => i.id === p.id)
        if (!identity) return { ok: false, msg: 'Identidad inexistente' }
        if (!this.data.users.some((u) => u.id === p.usuario_id))
          return { ok: false, msg: 'Usuario inexistente' }
        if (
          !this.userSubset(identity.usuario_id, p.rol_id) ||
          !this.userSubset(p.usuario_id, p.rol_id)
        )
          return { ok: false, msg: 'Usuario con privilegios superiores' }
        if (
          this.data.identities.some(
            (i) =>
              i.emisor === p.emisor &&
              i.sujeto === p.sujeto &&
              i.id !== p.id,
          )
        )
          return { ok: false, msg: 'Identidad duplicada' }
        identity.usuario_id = p.usuario_id
        identity.emisor = p.emisor
        identity.sujeto = p.sujeto
        identity.activo = Boolean(p.activo)
        const survival = this.survivalFailure(p)
        if (survival) return survival
        return { ok: true }
      }
      case 'app.admin_identidad_eliminar': {
        const denied = this.effectiveAdminFailure(p)
        if (denied) return denied
        const index = this.data.identities.findIndex((i) => i.id === p.id)
        if (index < 0) return { ok: false, msg: 'Identidad inexistente' }
        const identity = this.data.identities[index]
        if (!this.userSubset(identity.usuario_id, p.rol_id))
          return { ok: false, msg: 'Usuario con privilegios superiores' }
        this.data.identities.splice(index, 1)
        const survival = this.survivalFailure(p)
        if (survival) return survival
        return { ok: true }
      }
      default:
        throw Error('SP escritor no simulado: ' + sp)
    }
  }
  async executeLogInsertSP() {
    throw Error('No simulado')
  }
  async transaction(fn) {
    const previous = this.queue
    let release
    this.queue = new Promise((resolve) => {
      release = resolve
    })
    await previous
    const snapshot = structuredClone(this.data)
    this.inTransaction = true
    try {
      return await fn(this)
    } catch (error) {
      this.data = snapshot
      throw error
    } finally {
      this.inTransaction = false
      release()
    }
  }
  async close() {}
}
export function seedAuth() {
  return {
    users: [
      {
        id: 1,
        email: 'admin@ejemplo.cl',
        nombre: 'Admin',
        password_hash: 'pending',
        activo: true,
      },
    ],
    roles: [
      {
        id: 1,
        nombre: 'admin',
        activo: true,
        esAdmin: true,
        privilegios: [],
      },
    ],
    userRoles: [{ usuario_id: 1, rol_id: 1 }],
    nextId: { users: 2, roles: 2, identities: 1 },
  }
}
