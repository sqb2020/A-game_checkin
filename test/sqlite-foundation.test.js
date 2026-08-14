import assert from "node:assert/strict"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { QueryTypes } from "sequelize"
import { JsonStore } from "../lib/persistence/json-store.js"
import { assertAccountRepository } from "../lib/persistence/repository.js"
import { SqliteDatabase } from "../lib/persistence/sqlite/database.js"

async function temporaryDatabase() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "a-game-sqlite-"))
  return { directory, storage: path.join(directory, "accounts.sqlite") }
}

test("SQLite foundation initializes an independent, healthy database idempotently", async t => {
  const { directory, storage } = await temporaryDatabase()
  const database = new SqliteDatabase({ storage })
  t.after(async () => {
    await database.close()
    await fs.rm(directory, { recursive: true, force: true })
  })

  const [first, concurrent] = await Promise.all([
    database.initialize(),
    database.initialize(),
  ])
  const second = await database.initialize()

  assert.deepEqual(first, concurrent)
  assert.deepEqual(first, second)
  assert.deepEqual(first, {
    ok: true,
    backend: "sqlite",
    schemaVersion: 4,
    migrationCount: 4,
    integrity: "ok",
    foreignKeyErrors: 0,
  })
  assert.equal((await fs.stat(storage)).isFile(), true)

  const tables = await database.sequelize.query(
    "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
    { type: QueryTypes.SELECT },
  )
  const tableNames = new Set(tables.map(row => row.name))
  for (const expected of [
    "app_metadata",
    "schema_migrations",
    "users",
    "community_accounts",
    "credential_bundles",
    "checkin_targets",
    "checkin_attempts",
    "checkin_rewards",
    "code_subscriptions",
    "redemption_codes",
    "code_deliveries",
    "plugin_grants",
    "plugin_sync_state",
  ]) assert.equal(tableNames.has(expected), true, `缺少表 ${expected}`)
})

test("SQLite foundation rejects a changed checksum for an applied migration", async t => {
  const { directory, storage } = await temporaryDatabase()
  const original = new SqliteDatabase({ storage })
  await original.initialize()
  await original.close()

  const changed = new SqliteDatabase({
    storage,
    migrations: [{
      version: 1,
      name: "create_foundation_metadata",
      statements: ["CREATE TABLE changed_definition (id INTEGER PRIMARY KEY)"],
    }],
  })
  t.after(async () => {
    await changed.close()
    await fs.rm(directory, { recursive: true, force: true })
  })

  await assert.rejects(
    changed.initialize(),
    /已应用迁移不得修改/,
  )
})

test("SQLite foundation rolls back every statement when a migration fails", async t => {
  const { directory, storage } = await temporaryDatabase()
  const database = new SqliteDatabase({
    storage,
    migrations: [{
      version: 1,
      name: "broken_migration",
      statements: [
        "CREATE TABLE must_rollback (id INTEGER PRIMARY KEY)",
        "THIS IS NOT VALID SQL",
      ],
    }],
  })
  t.after(async () => {
    await database.close()
    await fs.rm(directory, { recursive: true, force: true })
  })

  await assert.rejects(database.initialize())
  const tables = await database.sequelize.query(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'must_rollback'",
    { type: QueryTypes.SELECT },
  )
  const migrations = await database.sequelize.query(
    "SELECT version FROM schema_migrations",
    { type: QueryTypes.SELECT },
  )
  assert.deepEqual(tables, [])
  assert.deepEqual(migrations, [])
})

test("JsonStore remains the active AccountRepository contract", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "a-game-json-"))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const store = assertAccountRepository(new JsonStore(path.join(directory, "accounts.json")))

  assert.deepEqual(await store.healthCheck(), {
    ok: true,
    backend: "json",
    version: 1,
  })
})
