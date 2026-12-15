'use strict'
const crypto = require('node:crypto')

const ROLES = {
  owner: ['*'],
  manager: [
    'property:read', 'property:write', 'property:delete',
    'lead:read', 'lead:write', 'lead:assign',
    'campaign:read', 'campaign:write', 'campaign:approve', 'campaign:publish',
    'lease:read', 'lease:write',
    'maintenance:read', 'maintenance:write',
    'inspection:read', 'inspection:write',
    'user:read', 'user:write',
    'audit:read',
  ],
  agent: [
    'property:read',
    'lead:read', 'lead:write',
    'campaign:read',
    'lease:read', 'lease:write',
    'maintenance:read', 'maintenance:write',
    'inspection:read', 'inspection:write',
    'user:read:self',
  ],
  viewer: [
    'property:read',
    'lead:read',
    'campaign:read',
    'lease:read',
    'maintenance:read',
    'inspection:read',
  ],
}

function permissionsFor(role) {
  const list = ROLES[role]
  if (!list) return []
  if (list.includes('*')) return ['*']
  return [...list]
}

function hasPermission(role, permission) {
  const perms = permissionsFor(role)
  if (perms.includes('*')) return true
  if (perms.includes(permission)) return true
  // allow :self variants to satisfy base read
  if (permission.endsWith(':self')) return hasPermission(role, permission.replace(':self', ''))
  return false
}

function hashPassword(password, salt = crypto.randomBytes(16)) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, key) => {
      if (err) return reject(err)
      resolve(`${salt.toString('hex')}:${key.toString('hex')}`)
    })
  })
}

function verifyPassword(password, stored) {
  return new Promise((resolve, reject) => {
    const [saltHex, keyHex] = String(stored || '').split(':')
    if (!saltHex || !keyHex) return resolve(false)
    const salt = Buffer.from(saltHex, 'hex')
    const expected = Buffer.from(keyHex, 'hex')
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, key) => {
      if (err) return reject(err)
      try { resolve(crypto.timingSafeEqual(key, expected)) } catch { resolve(false) }
    })
  })
}

function createToken(payload, secret, ttlSeconds = 3600) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const body = Buffer.from(JSON.stringify({ ...payload, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + ttlSeconds })).toString('base64url')
  const sig = crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url')
  return `${header}.${body}.${sig}`
}

function verifyToken(token, secret) {
  if (typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const [header, body, sig] = parts
  const expected = crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url')
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null
    return payload
  } catch { return null }
}

module.exports = {
  ROLES, permissionsFor, hasPermission,
  hashPassword, verifyPassword,
  createToken, verifyToken,
}
