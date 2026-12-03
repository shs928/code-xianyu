import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const DAY = 86_400_000
export const digest = (value) => createHash('sha256').update(value).digest('hex')
const formatCode = (raw) => 'BC-' + raw.match(/.{6}/g).join('-')

export class AppError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export function openStore(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000')
  db.exec(
    'CREATE TABLE IF NOT EXISTS licenses (' +
    'id INTEGER PRIMARY KEY, code_hash TEXT UNIQUE NOT NULL, suffix TEXT NOT NULL, note TEXT NOT NULL,' +
    'quota INTEGER NOT NULL CHECK(quota > 0), used INTEGER NOT NULL DEFAULT 0 CHECK(used BETWEEN 0 AND quota),' +
    'created_at INTEGER NOT NULL, expires_at INTEGER, activated_at INTEGER, revoked_at INTEGER, code TEXT) STRICT;' +
    'CREATE TABLE IF NOT EXISTS sessions (' +
    'token_hash TEXT PRIMARY KEY, role TEXT NOT NULL CHECK(role IN (\'client\',\'merchant\')), ' +
    'license_id INTEGER REFERENCES licenses(id), expires_at INTEGER NOT NULL, auth_tag TEXT) STRICT;' +
    'CREATE TABLE IF NOT EXISTS usage (' +
    'license_id INTEGER NOT NULL REFERENCES licenses(id), request_id TEXT NOT NULL, input_hash TEXT NOT NULL,' +
    'mode TEXT NOT NULL, created_at INTEGER NOT NULL, image BLOB,' +
    'PRIMARY KEY (license_id, request_id)) STRICT;' +
    'CREATE INDEX IF NOT EXISTS usage_created ON usage(created_at);' +
    'CREATE INDEX IF NOT EXISTS usage_license_created ON usage(license_id, created_at);' +
    'CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);'
  )

  function transaction(action) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = action()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  transaction(() => {
    if (!db.prepare('PRAGMA table_info(licenses)').all().some((column) => column.name === 'code')) {
      db.exec('ALTER TABLE licenses ADD COLUMN code TEXT')
    }
  })

  const licenseById = db.prepare('SELECT * FROM licenses WHERE id = ?')
  const sessionByToken = db.prepare('SELECT * FROM sessions WHERE token_hash = ? AND role = ? AND expires_at > ?')
  const usageByRequest = db.prepare('SELECT * FROM usage WHERE license_id = ? AND request_id = ?')

  function getSession(token, role) {
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return null
    return sessionByToken.get(digest(token), role, Date.now()) ?? null
  }

  function newSession(role, licenseId, expiresAt, merchantPassword = '') {
    const token = randomBytes(32).toString('hex')
    const authTag = merchantPassword ? digest(token + '\0' + merchantPassword) : null
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?, ?)')
      .run(digest(token), role, licenseId, expiresAt, authTag)
    return token
  }

  function deleteSession(token, role) {
    if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ? AND role = ?').run(digest(token), role)
  }

  function issue({ count, quota, note, days }) {
    const now = Date.now()
    const expiresAt = days ? now + days * DAY : null
    const insert = db.prepare('INSERT INTO licenses (code_hash, suffix, note, quota, created_at, expires_at, code) VALUES (?, ?, ?, ?, ?, ?, ?)')
    return transaction(() => Array.from({ length: count }, () => {
      const raw = randomBytes(12).toString('hex').toUpperCase()
      const suffix = raw.slice(-6)
      const code = formatCode(raw)
      insert.run(digest(raw), suffix, note, quota, now, expiresAt, code)
      return code
    }))
  }

  function redeem(raw, previousToken) {
    return transaction(() => {
      const row = db.prepare('SELECT * FROM licenses WHERE code_hash = ?').get(digest(raw))
      if (!row) throw new AppError(404, '授权码无效，请检查后重试。')
      assertUsable(row)
      const now = Date.now()
      db.prepare('UPDATE licenses SET activated_at = COALESCE(activated_at, ?), code = COALESCE(code, ?) WHERE id = ?')
        .run(now, formatCode(raw), row.id)
      const ttl = Math.min(30 * DAY, (row.expires_at ?? Infinity) - now)
      const token = newSession('client', row.id, now + ttl)
      deleteSession(previousToken, 'client')
      return { token, ttl, license: publicLicense(licenseById.get(row.id)) }
    })
  }

  function replay(licenseId, requestId, inputHash) {
    const prior = usageByRequest.get(licenseId, requestId)
    if (!prior) return null
    if (prior.input_hash !== inputHash) throw new AppError(409, '该请求已用于另一份内容，请重新操作。')
    if (!prior.image || prior.created_at + DAY <= Date.now()) {
      throw new AppError(409, '这次处理已完成，结果保留期已结束。')
    }
    return Buffer.from(prior.image)
  }

  function charge(licenseId, requestId, inputHash, mode, result) {
    if (!Buffer.isBuffer(result) || !result.length) throw new TypeError('Expected a code operation result buffer')
    return transaction(() => {
      const row = licenseById.get(licenseId)
      assertUsable(row, { allowUsed: true })
      const previous = replay(licenseId, requestId, inputHash)
      if (previous) return { result: previous, license: publicLicense(row) }
      assertUsable(row)
      db.prepare('UPDATE licenses SET used = used + 1 WHERE id = ?').run(licenseId)
      db.prepare('INSERT INTO usage VALUES (?, ?, ?, ?, ?, ?)').run(licenseId, requestId, inputHash, mode, Date.now(), result)
      return { result, license: publicLicense(licenseById.get(licenseId)) }
    })
  }

  const stateFilter = {
    all: '1',
    ready: 'revoked_at IS NULL AND (expires_at IS NULL OR expires_at > clock.now) AND used < quota AND activated_at IS NULL',
    active: 'revoked_at IS NULL AND (expires_at IS NULL OR expires_at > clock.now) AND used < quota AND activated_at IS NOT NULL',
    depleted: 'revoked_at IS NULL AND (expires_at IS NULL OR expires_at > clock.now) AND used >= quota',
    expired: 'revoked_at IS NULL AND expires_at <= clock.now',
    revoked: 'revoked_at IS NOT NULL',
  }
  function list({ query, status }) {
    const condition = Object.hasOwn(stateFilter, status) ? stateFilter[status] : stateFilter.all
    const filter = ' FROM licenses CROSS JOIN (SELECT ? AS now) clock WHERE (' + condition +
      ') AND (instr(lower(note), lower(?)) > 0 OR instr(lower(COALESCE(code, suffix)), lower(?)) > 0)'
    const records = db.prepare(
      'SELECT licenses.*, (SELECT max(created_at) FROM usage WHERE license_id = licenses.id) AS last_used_at' +
      filter + ' ORDER BY licenses.id DESC'
    ).all(Date.now(), query, query).map((row) => ({
      ...publicLicense(row), id: row.id, code: row.code, note: row.note,
      createdAt: row.created_at, lastUsedAt: row.last_used_at,
    }))
    const stats = db.prepare(
      'SELECT count(*) AS issued, COALESCE(sum(used), 0) AS used,' +
      ' COALESCE(sum(CASE WHEN revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?) AND used < quota THEN 1 ELSE 0 END), 0) AS available' +
      ' FROM licenses'
    ).get(Date.now())
    return { records, total: records.length, stats }
  }

  function revoke(id) {
    const result = db.prepare('UPDATE licenses SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ?').run(Date.now(), id)
    if (!result.changes) throw new AppError(404, '找不到这个授权码。')
  }

  function cleanup() {
    const now = Date.now()
    db.prepare('UPDATE usage SET image = NULL WHERE image IS NOT NULL AND created_at <= ?').run(now - DAY)
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now)
  }

  return {
    getSession, newSession, deleteSession, licenseById: (id) => licenseById.get(id), issue,
    redeem, replay, charge, list, revoke, cleanup, close: () => db.close(),
  }
}

export function publicLicense(row) {
  const status = row.revoked_at ? 'revoked'
    : row.expires_at && row.expires_at <= Date.now() ? 'expired'
    : row.used >= row.quota ? 'depleted'
    : row.activated_at ? 'active' : 'ready'
  return {
    suffix: row.suffix, quota: row.quota, used: row.used, remaining: row.quota - row.used,
    expiresAt: row.expires_at, activatedAt: row.activated_at, status,
  }
}

export function assertUsable(row, { allowUsed = false } = {}) {
  if (!row) throw new AppError(401, '请先输入授权码。')
  const { status } = publicLicense(row)
  if (status === 'revoked') throw new AppError(403, '授权码已停用，请联系商家。')
  if (status === 'expired') throw new AppError(403, '授权码已过期，请向商家获取新的授权码。')
  if (status === 'depleted' && !allowUsed) throw new AppError(403, '授权次数已用完，请输入新的授权码。')
}
