import crypto from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"
import { QueryTypes, Sequelize } from "sequelize"
import { SQLITE_MIGRATIONS } from "./migrations.js"

const MIGRATION_TABLE_SQL = `CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  checksum TEXT NOT NULL,
  applied_at TEXT NOT NULL
)`

export function migrationChecksum(migration) {
  const canonical = JSON.stringify({
    version: migration.version,
    name: migration.name,
    statements: migration.statements,
  })
  return crypto.createHash("sha256").update(canonical).digest("hex")
}

function validateMigrations(migrations) {
  let previous = 0
  for (const migration of migrations) {
    if (!Number.isInteger(migration.version) || migration.version <= previous) {
      throw new Error("SQLite 迁移版本必须是严格递增的正整数")
    }
    if (!migration.name || !Array.isArray(migration.statements) || !migration.statements.length) {
      throw new Error(`SQLite 迁移 ${migration.version} 定义不完整`)
    }
    previous = migration.version
  }
}

export class SqliteDatabase {
  constructor({
    storage,
    busyTimeoutMs = 5000,
    migrations = SQLITE_MIGRATIONS,
  }) {
    if (!storage) throw new TypeError("SQLite storage 路径不能为空")
    validateMigrations(migrations)
    this.storage = storage
    this.busyTimeoutMs = busyTimeoutMs
    this.migrations = [...migrations]
    this.sequelize = new Sequelize({
      dialect: "sqlite",
      storage,
      logging: false,
      retry: { max: 3 },
    })
    this.initialized = false
    this.initializing = null
  }

  async initialize() {
    if (this.initialized) return this.healthCheck()
    if (this.initializing) return this.initializing
    this.initializing = this.initializeOnce().finally(() => {
      this.initializing = null
    })
    return this.initializing
  }

  async initializeOnce() {
    if (this.storage !== ":memory:") {
      await fs.mkdir(path.dirname(path.resolve(this.storage)), { recursive: true, mode: 0o700 })
    }
    await this.sequelize.authenticate()
    if (this.storage !== ":memory:") await fs.chmod(this.storage, 0o600)
    await this.sequelize.query("PRAGMA foreign_keys = ON")
    await this.sequelize.query(`PRAGMA busy_timeout = ${Math.max(0, Number(this.busyTimeoutMs) || 0)}`)
    if (this.storage !== ":memory:") await this.sequelize.query("PRAGMA journal_mode = WAL")
    await this.sequelize.query(MIGRATION_TABLE_SQL)
    await this.applyMigrations()
    this.initialized = true
    return this.healthCheck()
  }

  async applyMigrations() {
    const applied = await this.sequelize.query(
      "SELECT version, name, checksum FROM schema_migrations ORDER BY version",
      { type: QueryTypes.SELECT },
    )
    const expected = new Map(this.migrations.map(item => [item.version, item]))

    for (const row of applied) {
      const migration = expected.get(Number(row.version))
      if (!migration) throw new Error(`数据库包含未知迁移版本 ${row.version}`)
      if (row.name !== migration.name || row.checksum !== migrationChecksum(migration)) {
        throw new Error(`SQLite 迁移 ${row.version} 校验失败，已应用迁移不得修改`)
      }
    }

    const appliedVersions = new Set(applied.map(row => Number(row.version)))
    for (const migration of this.migrations) {
      if (appliedVersions.has(migration.version)) continue
      await this.sequelize.transaction(async transaction => {
        for (const statement of migration.statements) {
          await this.sequelize.query(statement, { transaction })
        }
        await this.sequelize.query(
          `INSERT INTO schema_migrations (version, name, checksum, applied_at)
           VALUES (:version, :name, :checksum, CURRENT_TIMESTAMP)`,
          {
            replacements: {
              version: migration.version,
              name: migration.name,
              checksum: migrationChecksum(migration),
            },
            transaction,
          },
        )
      })
    }
  }

  async healthCheck() {
    await this.sequelize.authenticate()
    const integrity = await this.sequelize.query("PRAGMA integrity_check", {
      type: QueryTypes.SELECT,
    })
    const foreignKeyErrors = await this.sequelize.query("PRAGMA foreign_key_check", {
      type: QueryTypes.SELECT,
    })
    const migrations = await this.sequelize.query(
      "SELECT version, name, checksum, applied_at FROM schema_migrations ORDER BY version",
      { type: QueryTypes.SELECT },
    )
    const integrityValue = Object.values(integrity[0] ?? {})[0]
    return {
      ok: integrityValue === "ok" && foreignKeyErrors.length === 0,
      backend: "sqlite",
      schemaVersion: Number(migrations.at(-1)?.version ?? 0),
      migrationCount: migrations.length,
      integrity: integrityValue,
      foreignKeyErrors: foreignKeyErrors.length,
    }
  }

  async close() {
    await this.sequelize.close()
    this.initialized = false
  }
}
