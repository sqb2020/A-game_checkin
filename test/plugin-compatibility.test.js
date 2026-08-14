import assert from "node:assert/strict"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { CredentialBroker } from "../lib/accounts/credential-broker.js"
import {
  GenshinCompatibilityAdapter,
  normalizeMiyousheCookie,
} from "../lib/compat/genshin-adapter.js"
import { PluginCompatibilityBridge } from "../lib/compat/plugin-bridge.js"
import { CredentialVault } from "../lib/secrets/vault.js"
import { SqliteAccountRepository } from "../lib/persistence/sqlite/account-repository.js"
import { SqliteDatabase } from "../lib/persistence/sqlite/database.js"

const COOKIE_A = "cookie_token_v2=TOKEN-A==;account_mid_v2=MID;ltoken_v2=LT-A;ltmid_v2=MID;ltuid=123456;"
const COOKIE_B = "ltuid=123456;cookie_token_v2=TOKEN-B;account_mid_v2=MID;ltoken_v2=LT-B;ltmid_v2=MID;"

class MemoryStore {
  constructor(data) { this.data = structuredClone(data) }
  async read() { return structuredClone(this.data) }
  async transaction(mutator) {
    const data = structuredClone(this.data)
    const result = await mutator(data)
    this.data = data
    return result
  }
}

class FakeGenshinAdapter {
  constructor(target = null) {
    this.target = target
    this.upserts = []
  }
  async detect() {
    return {
      genshin: { installed: true },
      "StarRail-plugin": { installed: true, version: "1.0.0", sharedVia: "genshin" },
      "ZZZ-Plugin": { installed: true, version: "2.5.0", sharedVia: "genshin" },
    }
  }
  async listCredentials() { return this.target ? [structuredClone(this.target)] : [] }
  async getCredential() { return this.target ? structuredClone(this.target) : null }
  async upsertCredential(_userId, credential) {
    this.upserts.push(structuredClone(credential))
    this.target = structuredClone(credential)
    return { externalAccountId: credential.externalAccountId }
  }
}

function fixture({ target = null } = {}) {
  const vault = new CredentialVault(
    () => Buffer.alloc(32, 19).toString("base64"),
    { keyIdSource: () => "compat-test" },
  )
  const broker = new CredentialBroker({ vault })
  const account = {
    id: "account-1",
    communityId: "miyoushe",
    externalAccountId: "123456",
    displayName: "米游社 12***56",
    credentialStatus: "valid",
    credentialBundles: {},
    targets: [],
  }
  account.credentialBundles = broker.seal(account, {
    cookie: COOKIE_A,
    deviceId: "DEVICE-A",
  })
  const store = new MemoryStore({
    version: 1,
    users: {
      "qq:bot:user": {
        identity: "qq:bot:user",
        userId: "807581817",
        botId: "bot",
        accounts: [account],
      },
    },
    attempts: [],
    pluginGrants: {},
    pluginSyncState: {},
  })
  const adapter = new FakeGenshinAdapter(target)
  const transientStore = {
    async acquireLock() { return { key: "lock", owner: "owner" } },
    async releaseLock() { return true },
  }
  const registry = {
    get() {
      return {
        async validateCredential() {
          return { externalAccountId: "123456", displayName: "米游社" }
        },
      }
    },
  }
  const bridge = new PluginCompatibilityBridge({
    store,
    coordinator: {},
    credentialBroker: broker,
    registry,
    vault,
    transientStore,
    adapter,
  })
  return { account, adapter, bridge, broker, store, vault }
}

test("Miyoushe compatibility cookies are filtered and canonicalized without truncating equals", () => {
  const input = "unknown=DROP;ltuid=123456;cookie_token_v2=TOKEN==;account_mid_v2=MID;ltoken_v2=LT;"
  const normalized = normalizeMiyousheCookie(input)
  assert.equal(
    normalized,
    "ltuid=123456;account_mid_v2=MID;cookie_token_v2=TOKEN==;ltoken_v2=LT;",
  )
  assert.doesNotMatch(normalized, /unknown|DROP/)
  assert.throws(() => normalizeMiyousheCookie("ltuid=123456;"), /MIYOUSHE_COOKIE_INCOMPLETE/)
})

test("compatibility grants persist, enable auto sync, and revoke without deleting target login", async () => {
  const { adapter, bridge, store } = fixture({
    target: { externalAccountId: "123456", cookie: COOKIE_A, deviceId: "DEVICE-A" },
  })
  assert.equal((await bridge.grant("qq:bot:user")).count, 1)
  assert.equal((await bridge.setAutoSync("qq:bot:user", true)).enabled, true)
  const before = structuredClone(adapter.target)
  assert.equal((await bridge.revoke("qq:bot:user")).count, 1)
  assert.deepEqual(adapter.target, before)

  const data = await store.read()
  assert.equal(Object.values(data.pluginGrants)[0].status, "revoked")
  assert.equal(Object.values(data.pluginSyncState)[0].autoSync, false)
})

test("first export refuses to overwrite an independently different genshin credential", async () => {
  const { adapter, bridge, store } = fixture({
    target: { externalAccountId: "123456", cookie: COOKIE_B, deviceId: "DEVICE-B" },
  })
  await bridge.grant("qq:bot:user")
  const [result] = await bridge.syncUser("qq:bot:user")

  assert.deepEqual(result, {
    accountId: "account-1",
    accountName: "米游社 12***56",
    kind: "failed",
    errorCode: "TARGET_CREDENTIAL_CONFLICT",
  })
  assert.equal(adapter.upserts.length, 0)
  const serialized = JSON.stringify(await store.read())
  assert.doesNotMatch(serialized, /TOKEN-A|TOKEN-B|DEVICE-A|DEVICE-B/)
})

test("explicit confirmed export can resolve an initial conflict after online validation", async () => {
  const { adapter, bridge } = fixture({
    target: { externalAccountId: "123456", cookie: COOKIE_B, deviceId: "DEVICE-B" },
  })
  await bridge.grant("qq:bot:user")
  const [result] = await bridge.syncUser("qq:bot:user", { force: true })

  assert.equal(result.kind, "synced")
  assert.equal(adapter.upserts.length, 1)
  assert.equal(
    normalizeMiyousheCookie(adapter.target.cookie),
    normalizeMiyousheCookie(COOKIE_A),
  )
})

test("compatibility sync fails closed and redacts Redis client failures", async () => {
  const { adapter, bridge, store } = fixture()
  bridge.transientStore = {
    async acquireLock() { throw new Error("redis://user:secret@example.invalid") },
    async releaseLock() {},
  }
  await bridge.grant("qq:bot:user")
  const [result] = await bridge.syncUser("qq:bot:user")

  assert.equal(result.kind, "failed")
  assert.equal(result.errorCode, "SYNC_FAILED")
  assert.equal(adapter.upserts.length, 0)
  assert.doesNotMatch(JSON.stringify(await store.read()), /redis:\/\/|secret/)
})

test("authorized export writes a missing target once and stores only keyed fingerprints", async () => {
  const { adapter, bridge, store } = fixture()
  await bridge.grant("qq:bot:user")
  const [first] = await bridge.syncUser("qq:bot:user")
  const [second] = await bridge.syncUser("qq:bot:user")

  assert.equal(first.kind, "synced")
  assert.equal(second.kind, "unchanged")
  assert.equal(adapter.upserts.length, 1)
  const state = Object.values((await store.read()).pluginSyncState)[0]
  assert.match(state.sourceFingerprint, /^[a-f0-9]{64}$/)
  assert.equal(state.sourceFingerprint, state.targetFingerprint)
  assert.equal(state.status, "synced")
})

test("explicit genshin import routes a changed credential through online coordinator validation", async () => {
  const source = fixture({
    target: { externalAccountId: "123456", cookie: COOKIE_B, deviceId: "DEVICE-B" },
  })
  const calls = []
  source.bridge.coordinator = {
    async bindAccount(userContext, communityId, credential) {
      calls.push({ userContext, communityId, credential })
      return {
        account: {
          id: "account-1",
          displayName: "米游社 12***56",
        },
        targets: [],
      }
    },
  }
  const results = await source.bridge.importUser({
    identity: "qq:bot:user",
    userId: "807581817",
    botId: "bot",
  })

  assert.equal(results[0].kind, "updated")
  assert.equal(calls.length, 1)
  assert.equal(calls[0].communityId, "miyoushe")
  assert.equal(calls[0].credential.deviceId, "DEVICE-B")
  const state = Object.values((await source.store.read()).pluginSyncState)[0]
  assert.equal(state.direction, "import")
  assert.equal(state.status, "synced")
})

test("Genshin adapter uses official models and restores the cached credential on rejection", async () => {
  const saved = []
  const mys = {
    ltuid: "123456",
    ck: COOKIE_B,
    device: "OLD-DEVICE",
    type: "mys",
    uids: { gs: [] },
    setCkData(data) {
      this.ck = data.ck || this.ck
      this.device = data.device || this.device
    },
    async reqMysUid() { return { status: 1 } },
  }
  const user = {
    mysUsers: { 123456: mys },
    async addMysUser(value) { saved.push(value) },
    async save() {},
  }
  const adapter = new GenshinCompatibilityAdapter({
    modelLoader: async () => ({
      NoteUser: { create: async () => user },
      MysUser: { create: async () => mys },
    }),
  })

  const listed = await adapter.listCredentials("807581817")
  assert.equal(listed.length, 1)
  await assert.rejects(
    adapter.upsertCredential("807581817", {
      externalAccountId: "123456",
      cookie: COOKIE_A,
      deviceId: "NEW-DEVICE",
    }),
    /GENSHIN_CREDENTIAL_REJECTED/,
  )
  assert.equal(mys.ck, COOKIE_B)
  assert.equal(mys.device, "OLD-DEVICE")
  assert.equal(saved.length, 0)
})

test("compatibility grants and sync fingerprints survive SQLite restart", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "a-game-compat-sqlite-"))
  const storage = path.join(directory, "accounts.sqlite")
  let database = new SqliteDatabase({ storage })
  let repository = new SqliteAccountRepository(database)
  t.after(async () => {
    await repository.close().catch(() => {})
    await fs.rm(directory, { recursive: true, force: true })
  })
  const source = fixture()
  const snapshot = await source.store.read()
  await repository.transaction(data => Object.assign(data, snapshot))
  const bridge = new PluginCompatibilityBridge({
    ...source.bridge,
    store: repository,
    coordinator: {},
    credentialBroker: source.broker,
    registry: source.bridge.registry,
    vault: source.vault,
    transientStore: source.bridge.transientStore,
    adapter: source.adapter,
  })
  await bridge.grant("qq:bot:user")
  await bridge.syncUser("qq:bot:user")
  await repository.close()

  database = new SqliteDatabase({ storage })
  repository = new SqliteAccountRepository(database)
  const restarted = await repository.read()
  assert.equal(Object.values(restarted.pluginGrants)[0].status, "active")
  assert.match(
    Object.values(restarted.pluginSyncState)[0].sourceFingerprint,
    /^[a-f0-9]{64}$/,
  )
  assert.equal((await database.healthCheck()).schemaVersion, 4)
  await repository.transaction(data => {
    data.users["qq:bot:user"].accounts = []
  })
  const removed = await repository.read()
  assert.deepEqual(removed.pluginGrants, {})
  assert.deepEqual(removed.pluginSyncState, {})
})
