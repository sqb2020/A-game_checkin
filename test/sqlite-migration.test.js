import assert from "node:assert/strict"
import crypto from "node:crypto"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { QueryTypes } from "sequelize"
import { JsonStore } from "../lib/persistence/json-store.js"
import { SqliteDatabase } from "../lib/persistence/sqlite/database.js"
import {
  semanticDigest,
  SwitchingAccountRepository,
} from "../lib/persistence/sqlite/bootstrap.js"

function fixture() {
  return {
    version: 1,
    users: {
      "qq:100": {
        identity: "qq:100",
        userId: "100",
        botId: "200",
        accounts: [{
          id: "account-1",
          communityId: "miyoushe",
          externalAccountId: "300",
          displayName: "米游社 30***00",
          credentialStatus: "valid",
          credential: "v1.encrypted.credential.value",
          createdAt: "2026-08-01T00:00:00.000Z",
          updatedAt: "2026-08-02T00:00:00.000Z",
          targets: [{
            id: "target-1",
            externalId: "genshin:cn_gf01:400",
            displayName: "原神 · 测试角色",
            businessTimezone: "Asia/Shanghai",
            metadata: { gameKey: "genshin", uid: "400" },
            subscription: { enabled: true },
          }],
        }],
        codeSubscriptions: {
          genshin: { enabled: true, createdAt: "2026-08-03T00:00:00.000Z" },
        },
      },
    },
    attempts: [{
      id: "attempt-1",
      ownerIdentity: "qq:100",
      communityId: "miyoushe",
      accountId: "account-1",
      accountName: "米游社 30***00",
      targetId: "target-1",
      targetName: "原神 · 测试角色",
      businessDate: "2026-08-13",
      trigger: "automatic",
      attemptNo: 1,
      resultKind: "success",
      rewards: [{ name: "原石", count: 20, icon: "https://example.test/item.png" }],
      startedAt: "2026-08-13T01:00:00.000Z",
      finishedAt: "2026-08-13T01:00:01.000Z",
      durationMs: 1000,
    }],
    redemptionCodes: {
      "code-1": {
        id: "code-1",
        gameKey: "genshin",
        gameName: "原神",
        code: "REDACTED-CODE",
        expiresAt: "2026-08-20T00:00:00.000Z",
        firstSeenAt: "2026-08-13T00:00:00.000Z",
        lastSeenAt: "2026-08-13T00:00:00.000Z",
      },
    },
    codeDeliveries: {
      "qq:100:code-1": { deliveredAt: "2026-08-13T02:00:00.000Z" },
    },
  }
}

async function environment(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "a-game-migration-"))
  const jsonPath = path.join(directory, "accounts.json")
  const sqlitePath = path.join(directory, "accounts.sqlite")
  const markerPath = path.join(directory, ".sqlite-active")
  const backupDirectory = path.join(directory, "backups", "json")
  const stores = []
  t.after(async () => {
    for (const store of stores.reverse()) await store.close().catch(() => {})
    await fs.rm(directory, { recursive: true, force: true })
  })
  return {
    directory,
    jsonPath,
    sqlitePath,
    markerPath,
    backupDirectory,
    stores,
  }
}

function switching(env) {
  const store = new SwitchingAccountRepository({
    jsonStore: new JsonStore(env.jsonPath),
    database: new SqliteDatabase({ storage: env.sqlitePath }),
    jsonPath: env.jsonPath,
    backupDirectory: env.backupDirectory,
    markerPath: env.markerPath,
  })
  env.stores.push(store)
  return store
}

test("JSON migration backs up, verifies, switches once, and survives restart", async t => {
  const env = await environment(t)
  const source = fixture()
  const jsonStore = new JsonStore(env.jsonPath)
  await jsonStore.write(source)
  const originalJson = await fs.readFile(env.jsonPath, "utf8")

  const first = switching(env)
  const result = await first.ready
  assert.equal(result.ok, true)
  assert.equal(result.migrated, true)
  assert.equal(result.counts.users, 1)
  assert.equal(result.counts.accounts, 1)
  assert.equal(result.counts.targets, 1)
  assert.equal(result.counts.attempts, 1)
  assert.equal(result.counts.rewards, 1)
  assert.equal(
    result.backup.checksum,
    crypto.createHash("sha256").update(originalJson).digest("hex"),
  )
  assert.equal(semanticDigest(await first.read()), semanticDigest(source))
  assert.equal(await fs.readFile(env.markerPath, "utf8"), "sqlite-v1\n")
  assert.equal((await fs.readdir(env.backupDirectory)).length, 1)
  const credentialRows = await first.database.sequelize.query(
    "SELECT account_id, ciphertext FROM credential_bundles",
    { type: QueryTypes.SELECT },
  )
  const accountPayloads = await first.database.sequelize.query(
    "SELECT payload_json FROM community_accounts",
    { type: QueryTypes.SELECT },
  )
  assert.equal(credentialRows[0].ciphertext, source.users["qq:100"].accounts[0].credential)
  assert.equal(accountPayloads.some(row => row.payload_json.includes("credential")), false)

  await first.transaction(data => {
    data.users["qq:100"].botId = "201"
  })
  assert.equal(await fs.readFile(env.jsonPath, "utf8"), originalJson)

  await first.close()
  env.stores.splice(env.stores.indexOf(first), 1)
  const restarted = switching(env)
  const restartResult = await restarted.ready
  assert.deepEqual(restartResult, { ok: true, backend: "sqlite", migrated: false })
  assert.equal((await restarted.read()).users["qq:100"].botId, "201")
  assert.equal((await fs.readdir(env.backupDirectory)).length, 1)
})

test("migration failure keeps JSON authoritative when no cutover marker exists", async t => {
  const env = await environment(t)
  await new JsonStore(env.jsonPath).write(fixture())
  const database = {
    initialize: async () => { throw new Error("simulated SQLite failure") },
  }
  const store = new SwitchingAccountRepository({
    jsonStore: new JsonStore(env.jsonPath),
    database,
    jsonPath: env.jsonPath,
    backupDirectory: env.backupDirectory,
    markerPath: env.markerPath,
  })

  assert.deepEqual(await store.ready, {
    ok: false,
    backend: "json",
    fallback: true,
    errorCode: "SQLITE_MIGRATION_FAILED",
  })
  assert.equal((await store.read()).users["qq:100"].userId, "100")
})

test("an activated installation refuses unsafe JSON fallback", async t => {
  const env = await environment(t)
  await fs.writeFile(env.markerPath, "sqlite-v1\n")
  await new JsonStore(env.jsonPath).write(fixture())
  const store = new SwitchingAccountRepository({
    jsonStore: new JsonStore(env.jsonPath),
    database: { initialize: async () => { throw new Error("database unavailable") } },
    jsonPath: env.jsonPath,
    backupDirectory: env.backupDirectory,
    markerPath: env.markerPath,
  })

  assert.equal((await store.ready).errorCode, "SQLITE_REQUIRED_UNAVAILABLE")
  await assert.rejects(store.read(), error => error.code === "SQLITE_REQUIRED_UNAVAILABLE")
})

test("a committed SQLite cutover never falls back when the file marker cannot be written", async t => {
  const env = await environment(t)
  await new JsonStore(env.jsonPath).write(fixture())
  const blockedParent = path.join(env.directory, "marker-parent")
  await fs.writeFile(blockedParent, "not a directory")
  const store = new SwitchingAccountRepository({
    jsonStore: new JsonStore(env.jsonPath),
    database: new SqliteDatabase({ storage: env.sqlitePath }),
    jsonPath: env.jsonPath,
    backupDirectory: env.backupDirectory,
    markerPath: path.join(blockedParent, ".sqlite-active"),
  })
  env.stores.push(store)

  const result = await store.ready
  assert.equal(result.ok, true)
  assert.equal(result.backend, "sqlite")
  assert.equal(result.markerPending, true)
  await store.transaction(data => {
    data.users["qq:100"].botId = "sqlite-only"
  })
  assert.equal((await store.read()).users["qq:100"].botId, "sqlite-only")
  assert.equal((await new JsonStore(env.jsonPath).read()).users["qq:100"].botId, "200")
})
