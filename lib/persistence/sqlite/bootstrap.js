import crypto from "node:crypto"
import { constants } from "node:fs"
import fs from "node:fs/promises"
import path from "node:path"
import { QueryTypes } from "sequelize"
import { AccountRepository } from "../repository.js"
import { normalizeAccountData, SqliteAccountRepository } from "./account-repository.js"

function stable(value) {
  if (Array.isArray(value)) return value.map(stable)
  if (!value || typeof value !== "object") return value
  return Object.fromEntries(
    Object.keys(value).sort().map(key => [key, stable(value[key])]),
  )
}

function semanticDigest(value) {
  const normalized = normalizeAccountData(value)
  for (const user of Object.values(normalized.users)) {
    for (const account of user.accounts ?? []) delete account.credentialBundles
  }
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(stable(normalized)))
    .digest("hex")
}

export function summarizeAccountData(input) {
  const data = normalizeAccountData(input)
  const users = Object.values(data.users)
  const accounts = users.flatMap(user => user.accounts ?? [])
  const targets = accounts.flatMap(account => account.targets ?? [])
  const rewards = data.attempts.flatMap(attempt =>
    attempt.rewards ?? (attempt.reward ? [attempt.reward] : []),
  )
  const subscriptions = users.flatMap(user => Object.keys(user.codeSubscriptions ?? {}))
  return {
    users: users.length,
    accounts: accounts.length,
    targets: targets.length,
    attempts: data.attempts.length,
    rewards: rewards.filter(reward => reward?.name).length,
    codeSubscriptions: subscriptions.length,
    redemptionCodes: Object.keys(data.redemptionCodes).length,
    codeDeliveries: Object.keys(data.codeDeliveries).length,
  }
}

async function exists(file) {
  try {
    await fs.access(file)
    return true
  } catch (error) {
    if (error.code === "ENOENT") return false
    throw error
  }
}

async function writeMarker(markerPath) {
  await fs.mkdir(path.dirname(markerPath), { recursive: true, mode: 0o700 })
  const temporary = `${markerPath}.${process.pid}.tmp`
  await fs.writeFile(temporary, "sqlite-v1\n", { encoding: "utf8", mode: 0o600 })
  await fs.rename(temporary, markerPath)
}

async function backupJson(sourcePath, backupDirectory) {
  if (!(await exists(sourcePath))) return null
  const sourceContent = await fs.readFile(sourcePath)
  const sourceChecksum = crypto.createHash("sha256").update(sourceContent).digest("hex")
  await fs.mkdir(backupDirectory, { recursive: true, mode: 0o700 })
  const stamp = new Date().toISOString().replace(/[:.]/g, "-")
  const destination = path.join(backupDirectory, `accounts-before-sqlite-${stamp}.json`)
  await fs.copyFile(sourcePath, destination, constants.COPYFILE_EXCL)
  await fs.chmod(destination, 0o600)
  const content = await fs.readFile(destination)
  const checksum = crypto.createHash("sha256").update(content).digest("hex")
  if (checksum !== sourceChecksum) {
    throw new Error("JSON 迁移备份校验失败")
  }
  return {
    path: destination,
    bytes: content.length,
    checksum,
  }
}

class FailedRepository extends AccountRepository {
  constructor(error) {
    super()
    this.error = error
  }

  fail() {
    const error = new Error("SQLite 已切换但当前不可用，拒绝回退 JSON")
    error.code = "SQLITE_REQUIRED_UNAVAILABLE"
    error.cause = this.error
    throw error
  }

  async read() { return this.fail() }
  async transaction() { return this.fail() }
  async healthCheck() {
    return { ok: false, backend: "sqlite", errorCode: "SQLITE_REQUIRED_UNAVAILABLE" }
  }
}

export class SwitchingAccountRepository extends AccountRepository {
  constructor({ jsonStore, database, jsonPath, backupDirectory, markerPath }) {
    super()
    this.jsonStore = jsonStore
    this.database = database
    this.sqliteStore = new SqliteAccountRepository(database)
    this.jsonPath = jsonPath
    this.backupDirectory = backupDirectory
    this.markerPath = markerPath
    this.backend = null
    this.ready = this.initialize()
  }

  async initialize() {
    const markerExists = await exists(this.markerPath)
    try {
      await this.database.initialize()
      const rows = await this.database.sequelize.query(
        "SELECT value FROM app_metadata WHERE key = 'active_repository'",
        { type: QueryTypes.SELECT },
      )
      if (rows[0]?.value === "sqlite-v1") {
        this.backend = this.sqliteStore
        if (!markerExists) await writeMarker(this.markerPath)
        return { ok: true, backend: "sqlite", migrated: false }
      }
      if (markerExists) {
        throw new Error("检测到 SQLite 切换标记，但数据库缺少激活记录")
      }

      const source = normalizeAccountData(await this.jsonStore.read())
      const backup = await backupJson(this.jsonPath, this.backupDirectory)
      const expectedSummary = summarizeAccountData(source)
      const expectedDigest = semanticDigest(source)
      await this.database.sequelize.transaction(async transaction => {
        await this.sqliteStore.replaceSnapshot(source, transaction, { activate: true })
        const imported = await this.sqliteStore.readSnapshot(transaction)
        const actualSummary = summarizeAccountData(imported)
        if (JSON.stringify(actualSummary) !== JSON.stringify(expectedSummary)) {
          throw new Error("JSON 到 SQLite 数量核对失败")
        }
        if (semanticDigest(imported) !== expectedDigest) {
          throw new Error("JSON 到 SQLite 语义校验失败")
        }
        await this.database.sequelize.query(
          `INSERT INTO app_metadata (key, value, updated_at)
           VALUES ('legacy_source_digest', :digest, CURRENT_TIMESTAMP)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
          { replacements: { digest: expectedDigest }, transaction },
        )
      })
      await writeMarker(this.markerPath)
      this.backend = this.sqliteStore
      return {
        ok: true,
        backend: "sqlite",
        migrated: true,
        backup: backup ? { bytes: backup.bytes, checksum: backup.checksum } : null,
        counts: expectedSummary,
      }
    } catch (error) {
      this.initializationError = error
      let databaseActive = false
      try {
        const rows = await this.database.sequelize.query(
          "SELECT value FROM app_metadata WHERE key = 'active_repository'",
          { type: QueryTypes.SELECT },
        )
        databaseActive = rows[0]?.value === "sqlite-v1"
      } catch {}
      if (databaseActive) {
        this.backend = this.sqliteStore
        return {
          ok: true,
          backend: "sqlite",
          migrated: true,
          markerPending: true,
          errorCode: "SQLITE_MARKER_WRITE_FAILED",
        }
      }
      if (markerExists) {
        this.backend = new FailedRepository(error)
        return {
          ok: false,
          backend: "sqlite",
          errorCode: "SQLITE_REQUIRED_UNAVAILABLE",
        }
      }
      await this.database.close?.().catch(() => {})
      this.backend = this.jsonStore
      return {
        ok: false,
        backend: "json",
        fallback: true,
        errorCode: "SQLITE_MIGRATION_FAILED",
      }
    }
  }

  async resolved() {
    await this.ready
    return this.backend
  }

  async read() {
    return (await this.resolved()).read()
  }

  async transaction(mutator) {
    return (await this.resolved()).transaction(mutator)
  }

  async healthCheck() {
    const backend = await this.resolved()
    return backend.healthCheck()
  }

  async close() {
    await this.ready
    if (this.backend === this.sqliteStore) await this.sqliteStore.close()
    else await this.database.close?.().catch(() => {})
  }
}

export { semanticDigest }
