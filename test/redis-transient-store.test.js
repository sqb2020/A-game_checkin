import assert from "node:assert/strict"
import test from "node:test"
import {
  RedisTransientStore,
  RedisUnavailableError,
} from "../lib/transient/redis-store.js"

class FakeRedis {
  constructor() {
    this.isReady = true
    this.isOpen = true
    this.values = new Map()
    this.expiry = new Map()
    this.rate = new Map()
    this.setCalls = []
  }

  async ping() { return "PONG" }
  async get(key) { return this.values.get(key) ?? null }
  async del(key) { return this.values.delete(key) ? 1 : 0 }

  async set(key, value, options = {}) {
    this.setCalls.push({ key, options })
    if (options.NX && this.values.has(key)) return null
    this.values.set(key, value)
    this.expiry.set(key, options.EX ?? options.PX)
    return "OK"
  }

  async eval(script, { keys, arguments: args }) {
    const [key] = keys
    if (script.includes("INCR")) {
      const count = (this.rate.get(key) ?? 0) + 1
      this.rate.set(key, count)
      return [count, Number(args[0])]
    }
    if (this.values.get(key) === args[0]) {
      this.values.delete(key)
      return 1
    }
    return 0
  }
}

test("RedisTransientStore stores namespaced sessions with mandatory TTL", async () => {
  const redis = new FakeRedis()
  const store = new RedisTransientStore({ clientSource: () => redis, environment: "test" })

  await store.setSession("sms", "qq:bot:user", { phone: "18888888888" }, 300)
  assert.deepEqual(await store.getSession("sms", "qq:bot:user"), {
    phone: "18888888888",
  })
  assert.equal(redis.setCalls[0].key, "agame:test:login:sms:qq%3Abot%3Auser")
  assert.deepEqual(redis.setCalls[0].options, { EX: 300 })
  await store.deleteSession("sms", "qq:bot:user")
  assert.equal(await store.getSession("sms", "qq:bot:user"), null)
})

test("RedisTransientStore only releases a lock held by the same random owner", async () => {
  const redis = new FakeRedis()
  const store = new RedisTransientStore({ clientSource: () => redis })
  const lock = await store.acquireLock("checkin", "target:2026-08-14", 300000)

  assert.ok(lock)
  assert.equal(await store.acquireLock("checkin", "target:2026-08-14", 300000), null)
  assert.equal(await store.releaseLock({ ...lock, owner: "another-owner" }), false)
  assert.equal(redis.values.has(lock.key), true)
  assert.equal(await store.releaseLock(lock), true)
  assert.equal(redis.values.has(lock.key), false)
  assert.deepEqual(redis.setCalls[0].options, { NX: true, PX: 300000 })
})

test("RedisTransientStore rate limits within a TTL window", async () => {
  const redis = new FakeRedis()
  const store = new RedisTransientStore({ clientSource: () => redis })

  assert.equal((await store.consumeRateLimit("miyoushe", "user", {
    limit: 2,
    windowSeconds: 600,
  })).allowed, true)
  assert.equal((await store.consumeRateLimit("miyoushe", "user", {
    limit: 2,
    windowSeconds: 600,
  })).allowed, true)
  const blocked = await store.consumeRateLimit("miyoushe", "user", {
    limit: 2,
    windowSeconds: 600,
  })
  assert.equal(blocked.allowed, false)
  assert.equal(blocked.ttlSeconds, 600)
})

test("RedisTransientStore fails closed without exposing client errors", async () => {
  const store = new RedisTransientStore({ clientSource: () => ({
    isReady: true,
    isOpen: true,
    get() { throw new Error("redis://user:secret@example.invalid") },
    set() {},
  }) })

  await assert.rejects(
    store.getSession("sms", "user"),
    error => {
      assert.ok(error instanceof RedisUnavailableError)
      assert.equal(error.code, "REDIS_UNAVAILABLE")
      assert.doesNotMatch(error.message, /secret|redis:\/\//)
      return true
    },
  )
})
