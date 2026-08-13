import assert from "node:assert/strict"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { QueryTypes } from "sequelize"
import { CredentialBroker } from "../lib/accounts/credential-broker.js"
import { LoginService } from "../lib/accounts/login-service.js"
import { CommunityAdapter } from "../lib/communities/base.js"
import { CommunityRegistry } from "../lib/communities/registry.js"
import { CheckinCoordinator } from "../lib/core/coordinator.js"
import { SqliteAccountRepository } from "../lib/persistence/sqlite/account-repository.js"
import { SqliteDatabase } from "../lib/persistence/sqlite/database.js"
import { CredentialVault } from "../lib/secrets/vault.js"

class UnifiedMiyousheAdapter extends CommunityAdapter {
  constructor() {
    super("miyoushe", "米游社")
    this.received = null
  }

  normalizeCredential(input) {
    return { cookie: input.cookie, deviceId: input.deviceId }
  }

  async validateCredential() {
    return { externalAccountId: "mys-1", displayName: "米游社账号" }
  }

  async discoverTargets() {
    return [{
      externalId: "genshin:role-1",
      displayName: "原神 · 角色",
      businessTimezone: "Asia/Shanghai",
      metadata: { gameKey: "genshin" },
    }]
  }

  async checkIn(credential) {
    this.received = credential
    return { kind: "success", reward: { name: "原石", count: 20 } }
  }
}

test("LoginService and internal Broker persist v2 packages and survive SQLite restart", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "a-game-unified-"))
  const storage = path.join(directory, "accounts.sqlite")
  const adapter = new UnifiedMiyousheAdapter()
  const registry = new CommunityRegistry([adapter])
  const vault = new CredentialVault(
    () => Buffer.alloc(32, 12).toString("base64"),
    { keyIdSource: () => "integration-key" },
  )
  const broker = new CredentialBroker({ vault })
  let database = new SqliteDatabase({ storage })
  let store = new SqliteAccountRepository(database)
  t.after(async () => {
    await store.close().catch(() => {})
    await fs.rm(directory, { recursive: true, force: true })
  })
  const coordinator = new CheckinCoordinator({
    registry,
    store,
    vault,
    config: {
      scheduler: { defaultHour: 9 },
      retry: { maxAttempts: 1, baseDelayMs: 1 },
      storage: { attemptRetentionDays: 90 },
    },
    loginService: new LoginService({ registry }),
    credentialBroker: broker,
  })
  const user = { identity: "qq:test", userId: "test", botId: "bot" }

  await coordinator.bindAccount(user, "miyoushe", {
    cookie: "cookie-secret",
    deviceId: "device-secret",
  })
  const rows = await database.sequelize.query(
    `SELECT kind, format_version, key_id, fingerprint, ciphertext
     FROM credential_bundles ORDER BY kind`,
    { type: QueryTypes.SELECT },
  )
  assert.deepEqual(rows.map(row => row.kind), ["basic", "device"])
  assert.equal(rows.every(row => row.format_version === 2), true)
  assert.equal(rows.every(row => row.key_id === "integration-key"), true)
  assert.equal(rows.every(row => /^[a-f0-9]{64}$/.test(row.fingerprint)), true)
  assert.equal(rows.some(row => row.ciphertext.includes("secret")), false)

  await store.close()
  database = new SqliteDatabase({ storage })
  store = new SqliteAccountRepository(database)
  const restartedCoordinator = new CheckinCoordinator({
    registry,
    store,
    vault,
    config: {
      scheduler: { defaultHour: 9 },
      retry: { maxAttempts: 1, baseDelayMs: 1 },
      storage: { attemptRetentionDays: 90 },
    },
    loginService: new LoginService({ registry }),
    credentialBroker: broker,
  })
  const result = await restartedCoordinator.runUser(user.identity)
  assert.equal(result[0].kind, "success")
  assert.deepEqual(adapter.received, {
    cookie: "cookie-secret",
    deviceId: "device-secret",
  })
  const persisted = await store.read()
  assert.equal(persisted.attempts.length, 1)
  assert.deepEqual(Object.keys(persisted.users[user.identity].accounts[0].credentialBundles).sort(), [
    "basic",
    "device",
  ])
})
