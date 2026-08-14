import fs from "node:fs/promises"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { rootDir } from "../config.js"

const COOKIE_FIELDS = Object.freeze([
  "ltuid",
  "ltuid_v2",
  "account_id",
  "account_id_v2",
  "account_mid_v2",
  "cookie_token",
  "cookie_token_v2",
  "ltoken",
  "ltoken_v2",
  "ltmid_v2",
  "mi18nLang",
])

export class GenshinCompatibilityAdapter {
  constructor({ pluginsRoot = path.dirname(rootDir), modelLoader } = {}) {
    this.pluginsRoot = pluginsRoot
    this.modelLoader = modelLoader
    this.models = null
  }

  async detect() {
    const genshin = await exists(path.join(this.pluginsRoot, "genshin", "model", "mys", "MysUser.js"))
    const starRail = await packageVersion(path.join(this.pluginsRoot, "StarRail-plugin", "package.json"))
    const zzz = await packageVersion(path.join(this.pluginsRoot, "ZZZ-Plugin", "package.json"))
    return {
      genshin: { installed: genshin },
      "StarRail-plugin": { installed: Boolean(starRail), version: starRail, sharedVia: "genshin" },
      "ZZZ-Plugin": { installed: Boolean(zzz), version: zzz, sharedVia: "genshin" },
    }
  }

  async listCredentials(userId) {
    const { NoteUser } = await this.loadModels()
    const user = await NoteUser.create(String(userId))
    return Object.values(user.mysUsers ?? {}).flatMap(mys => {
      if (!mys?.ck || !mys?.ltuid) return []
      return [{
        externalAccountId: String(mys.ltuid),
        cookie: normalizeMiyousheCookie(mys.ck),
        deviceId: String(mys.device ?? ""),
      }]
    })
  }

  async getCredential(userId, externalAccountId) {
    const credentials = await this.listCredentials(userId)
    return credentials.find(item => item.externalAccountId === String(externalAccountId)) ?? null
  }

  async upsertCredential(userId, credential) {
    const { NoteUser, MysUser } = await this.loadModels()
    const accountId = String(credential.externalAccountId)
    const cookie = normalizeMiyousheCookie(credential.cookie)
    const user = await NoteUser.create(String(userId))
    const mys = await MysUser.create(accountId)
    const previous = {
      ck: mys.ck,
      device: mys.device,
      type: mys.type,
      uids: structuredClone(mys.uids ?? {}),
    }
    mys.setCkData({ ck: cookie, device: credential.deviceId || mys.device })
    const validation = await mys.reqMysUid()
    if (validation?.status !== 0) {
      Object.assign(mys, previous)
      throw new Error("GENSHIN_CREDENTIAL_REJECTED")
    }
    await user.addMysUser(mys)
    await user.save()
    return { externalAccountId: accountId, games: Object.keys(mys.uids ?? {}) }
  }

  async loadModels() {
    if (this.models) return this.models
    if (this.modelLoader) {
      this.models = await this.modelLoader()
      return this.models
    }
    const base = path.join(this.pluginsRoot, "genshin", "model", "mys")
    const [{ default: NoteUser }, { default: MysUser }] = await Promise.all([
      import(pathToFileURL(path.join(base, "NoteUser.js")).href),
      import(pathToFileURL(path.join(base, "MysUser.js")).href),
    ])
    this.models = { NoteUser, MysUser }
    return this.models
  }
}

export function normalizeMiyousheCookie(input) {
  const values = new Map()
  for (const part of String(input ?? "").split(";")) {
    const separator = part.indexOf("=")
    if (separator <= 0) continue
    const key = part.slice(0, separator).trim()
    const value = part.slice(separator + 1).trim()
    if (COOKIE_FIELDS.includes(key) && value) values.set(key, value)
  }
  const hasToken = values.has("cookie_token_v2") || values.has("cookie_token")
  const hasAccount = ["ltuid", "ltuid_v2", "account_id", "account_id_v2", "ltmid_v2"]
    .some(key => values.has(key))
  if (!hasToken || !hasAccount) throw new Error("MIYOUSHE_COOKIE_INCOMPLETE")
  return COOKIE_FIELDS
    .filter(key => values.has(key))
    .map(key => `${key}=${values.get(key)}`)
    .join(";") + ";"
}

async function exists(filePath) {
  try {
    await fs.access(filePath)
    return true
  } catch {
    return false
  }
}

async function packageVersion(filePath) {
  try {
    const value = JSON.parse(await fs.readFile(filePath, "utf8"))
    return String(value.version ?? "unknown")
  } catch {
    return null
  }
}

export { COOKIE_FIELDS }
