import crypto from "node:crypto"

const RELEASE_LOCK_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0
`

const RATE_LIMIT_SCRIPT = `
local count = redis.call("INCR", KEYS[1])
if count == 1 then
  redis.call("EXPIRE", KEYS[1], ARGV[1])
end
local ttl = redis.call("TTL", KEYS[1])
return {count, ttl}
`

export class RedisUnavailableError extends Error {
  constructor() {
    super("Redis 临时状态服务不可用")
    this.name = "RedisUnavailableError"
    this.code = "REDIS_UNAVAILABLE"
  }
}

export class RedisTransientStore {
  constructor({
    clientSource = () => globalThis.redis,
    environment = "prod",
    namespace = "agame",
  } = {}) {
    this.clientSource = clientSource
    this.environment = safeSegment(environment)
    this.namespace = safeSegment(namespace)
  }

  key(...parts) {
    if (!parts.length) throw new TypeError("Redis 键用途不能为空")
    return [this.namespace, this.environment, ...parts.map(safeSegment)].join(":")
  }

  client() {
    const client = this.clientSource?.()
    if (!client || typeof client.get !== "function" || typeof client.set !== "function") {
      throw new RedisUnavailableError()
    }
    if (client.isReady === false || client.isOpen === false) {
      throw new RedisUnavailableError()
    }
    return client
  }

  async requireAvailable() {
    return this.execute(async client => {
      if (typeof client.ping === "function") await client.ping()
      return true
    })
  }

  async setSession(channel, sessionId, value, ttlSeconds) {
    const ttl = positiveInteger(ttlSeconds, "会话 TTL")
    const key = this.key("login", channel, sessionId)
    await this.execute(client => client.set(key, JSON.stringify(value), { EX: ttl }))
    return { key, expiresAt: Date.now() + ttl * 1000 }
  }

  async getSession(channel, sessionId) {
    const value = await this.execute(client => client.get(this.key("login", channel, sessionId)))
    if (value == null) return null
    try {
      return JSON.parse(value)
    } catch {
      await this.deleteSession(channel, sessionId).catch(() => {})
      return null
    }
  }

  async deleteSession(channel, sessionId) {
    return this.execute(client => client.del(this.key("login", channel, sessionId)))
  }

  async acquireLock(scope, identity, ttlMs) {
    const ttl = positiveInteger(ttlMs, "锁 TTL")
    const key = this.key("lock", scope, identity)
    const owner = crypto.randomBytes(24).toString("base64url")
    const result = await this.execute(client => client.set(key, owner, { NX: true, PX: ttl }))
    return result === "OK" ? { key, owner } : null
  }

  async releaseLock(lock) {
    if (!lock?.key || !lock?.owner) return false
    const result = await this.execute(client => client.eval(RELEASE_LOCK_SCRIPT, {
      keys: [lock.key],
      arguments: [lock.owner],
    }))
    return Number(result) === 1
  }

  async consumeRateLimit(scope, identity, { limit, windowSeconds }) {
    const maximum = positiveInteger(limit, "限流次数")
    const window = positiveInteger(windowSeconds, "限流窗口")
    const result = await this.execute(client => client.eval(RATE_LIMIT_SCRIPT, {
      keys: [this.key("rate", scope, identity)],
      arguments: [String(window)],
    }))
    const count = Number(result?.[0] ?? maximum + 1)
    const ttlSeconds = Math.max(0, Number(result?.[1] ?? window))
    return { allowed: count <= maximum, count, limit: maximum, ttlSeconds }
  }

  async execute(operation) {
    try {
      return await operation(this.client())
    } catch (error) {
      if (error instanceof RedisUnavailableError) throw error
      throw new RedisUnavailableError()
    }
  }
}

function safeSegment(value) {
  const text = String(value ?? "").trim()
  if (!text) throw new TypeError("Redis 键片段不能为空")
  return encodeURIComponent(text)
}

function positiveInteger(value, name) {
  const number = Number(value)
  if (!Number.isInteger(number) || number <= 0) throw new TypeError(`${name}必须是正整数`)
  return number
}

export { RATE_LIMIT_SCRIPT, RELEASE_LOCK_SCRIPT }
