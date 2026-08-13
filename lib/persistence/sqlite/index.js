import path from "node:path"
import { config, rootDir } from "../../config.js"
import { SqliteDatabase } from "./database.js"

export function createAccountDatabase(options = {}) {
  const sqliteConfig = config.storage?.sqlite ?? {}
  const configuredPath = sqliteConfig.path ?? "data/accounts.sqlite"
  const storage = options.storage ?? (
    path.isAbsolute(configuredPath) ? configuredPath : path.join(rootDir, configuredPath)
  )
  return new SqliteDatabase({
    busyTimeoutMs: sqliteConfig.busyTimeoutMs,
    ...options,
    storage,
  })
}

export { migrationChecksum, SqliteDatabase } from "./database.js"
export { SQLITE_MIGRATIONS } from "./migrations.js"
export { SqliteAccountRepository } from "./account-repository.js"
export { SwitchingAccountRepository } from "./bootstrap.js"
