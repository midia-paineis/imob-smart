'use strict'
const { hasPermission } = require('../auth')

function authorize(permission, _options = {}) {
  return async (_req, _res, next) => {
    try {
      const role = _req.role
      if (!role) {
        return _res.status(401).json({ error: 'Não autenticado' })
      }
      if (!hasPermission(role, permission)) {
        return _res.status(403).json({ error: 'Sem permissão', required: permission, role })
      }
      return next()
    } catch (e) {
      return _res.status(500).json({ error: 'Erro interno', detail: e.message })
    }
  }
}

function authorizeWithMinRole(minRoleLevel) {
  const levels = { viewer: 1, agent: 2, manager: 3, owner: 4 }
  return async (_req, _res, next) => {
    try {
      const role = _req.role
      if (!role) return _res.status(401).json({ error: 'Não autenticado' })
      const roleLevel = levels[role] || 0
      const minLevel = levels[minRoleLevel] || 0
      if (roleLevel >= minLevel) return next()
      return _res.status(403).json({ error: 'Nível insuficiente', role, minRole: minRoleLevel })
    } catch (e) {
      return _res.status(500).json({ error: 'Erro interno', detail: e.message })
    }
  }
}

module.exports = { authorize, authorizeWithMinRole }
