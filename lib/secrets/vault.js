import crypto from "node:crypto"

const LEGACY_VERSION = "v1"
const CURRENT_VERSION = 2
const ALGORITHM = "A256GCM"

export class VaultConfigurationError extends Error {}

export class CredentialVault {
  constructor(
    keySource = () => process.env.A_GAME_CHECKIN_MASTER_KEY,
    {
      keyIdSource = () => process.env.A_GAME_CHECKIN_KEY_ID || "default",
      oldKeysSource = () => process.env.A_GAME_CHECKIN_OLD_KEYS,
    } = {},
  ) {
    this.keySource = keySource
    this.keyIdSource = keyIdSource
    this.oldKeysSource = oldKeysSource
  }

  parseKey(input) {
    if (!input) {
      throw new VaultConfigurationError(
        "未配置 A_GAME_CHECKIN_MASTER_KEY，拒绝以明文保存签到凭证",
      )
    }

    if (/^[a-f\d]{64}$/i.test(input)) return Buffer.from(input, "hex")

    const decoded = Buffer.from(input, "base64")
    if (decoded.length === 32 && decoded.toString("base64").replace(/=+$/, "") === input.replace(/=+$/, "")) {
      return decoded
    }

    throw new VaultConfigurationError(
      "A_GAME_CHECKIN_MASTER_KEY 必须是 32 字节 Base64 或 64 位十六进制密钥",
    )
  }

  currentKeyId() {
    const keyId = String(this.keyIdSource() ?? "").trim()
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(keyId)) {
      throw new VaultConfigurationError("A_GAME_CHECKIN_KEY_ID 格式无效")
    }
    return keyId
  }

  keyring() {
    const keys = new Map([[this.currentKeyId(), this.parseKey(this.keySource())]])
    const source = this.oldKeysSource()
    if (!source) return keys
    let parsed
    try {
      parsed = typeof source === "string" ? JSON.parse(source) : source
    } catch {
      throw new VaultConfigurationError("A_GAME_CHECKIN_OLD_KEYS 必须是 JSON 对象")
    }
    for (const [keyId, value] of Object.entries(parsed ?? {})) {
      if (!keys.has(keyId)) keys.set(keyId, this.parseKey(value))
    }
    return keys
  }

  getKey(keyId = this.currentKeyId()) {
    const key = this.keyring().get(keyId)
    if (!key) throw new VaultConfigurationError(`缺少凭证密钥版本：${keyId}`)
    return key
  }

  aad(context) {
    const required = ["accountId", "communityId", "kind", "formatVersion"]
    for (const key of required) {
      if (context?.[key] === undefined || context[key] === null || context[key] === "") {
        throw new TypeError(`凭证加密上下文缺少 ${key}`)
      }
    }
    return Buffer.from([
      context.accountId,
      context.communityId,
      context.kind,
      context.formatVersion,
    ].map(String).join("|"), "utf8")
  }

  encrypt(value, context) {
    if (!context) return this.encryptLegacy(value)
    const keyId = this.currentKeyId()
    const iv = crypto.randomBytes(12)
    const cipher = crypto.createCipheriv("aes-256-gcm", this.getKey(keyId), iv)
    cipher.setAAD(this.aad(context))
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify(value), "utf8"),
      cipher.final(),
    ])
    const tag = cipher.getAuthTag()
    return JSON.stringify({
      version: CURRENT_VERSION,
      keyId,
      algorithm: ALGORITHM,
      iv: iv.toString("base64url"),
      tag: tag.toString("base64url"),
      ciphertext: ciphertext.toString("base64url"),
    })
  }

  encryptLegacy(value) {
    const iv = crypto.randomBytes(12)
    const cipher = crypto.createCipheriv("aes-256-gcm", this.getKey(), iv)
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify(value), "utf8"),
      cipher.final(),
    ])
    const tag = cipher.getAuthTag()
    return [LEGACY_VERSION, iv, tag, ciphertext].map(item =>
      Buffer.isBuffer(item) ? item.toString("base64url") : item,
    ).join(".")
  }

  decrypt(payload, context) {
    if (String(payload).startsWith(`${LEGACY_VERSION}.`)) return this.decryptLegacy(payload)
    let envelope
    try {
      envelope = JSON.parse(String(payload))
    } catch {
      throw new Error("无法识别的凭证密文格式")
    }
    if (envelope.version !== CURRENT_VERSION || envelope.algorithm !== ALGORITHM) {
      throw new Error("无法识别的凭证密文格式")
    }
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      this.getKey(envelope.keyId),
      Buffer.from(envelope.iv, "base64url"),
    )
    decipher.setAAD(this.aad(context))
    decipher.setAuthTag(Buffer.from(envelope.tag, "base64url"))
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertext, "base64url")),
      decipher.final(),
    ])
    return JSON.parse(plaintext.toString("utf8"))
  }

  decryptLegacy(payload) {
    const [version, ivText, tagText, ciphertextText] = String(payload).split(".")
    if (version !== LEGACY_VERSION || !ivText || !tagText || !ciphertextText) {
      throw new Error("无法识别的凭证密文格式")
    }
    let lastError
    for (const key of this.keyring().values()) {
      try {
        const decipher = crypto.createDecipheriv(
          "aes-256-gcm",
          key,
          Buffer.from(ivText, "base64url"),
        )
        decipher.setAuthTag(Buffer.from(tagText, "base64url"))
        const plaintext = Buffer.concat([
          decipher.update(Buffer.from(ciphertextText, "base64url")),
          decipher.final(),
        ])
        return JSON.parse(plaintext.toString("utf8"))
      } catch (error) {
        lastError = error
      }
    }
    throw lastError ?? new Error("无法解密旧版凭证")
  }

  metadata(payload) {
    if (String(payload).startsWith(`${LEGACY_VERSION}.`)) {
      return { version: 1, keyId: null, algorithm: ALGORITHM }
    }
    const envelope = JSON.parse(String(payload))
    return {
      version: envelope.version,
      keyId: envelope.keyId,
      algorithm: envelope.algorithm,
    }
  }

  fingerprint(value) {
    const normalized = JSON.stringify(sortObject(value))
    const fingerprintKey = crypto.hkdfSync(
      "sha256",
      this.getKey(),
      Buffer.from("A-game-checkin credential fingerprint", "utf8"),
      Buffer.from("v1", "utf8"),
      32,
    )
    return crypto.createHmac("sha256", fingerprintKey).update(normalized).digest("hex")
  }
}

function sortObject(value) {
  if (Array.isArray(value)) return value.map(sortObject)
  if (!value || typeof value !== "object") return value
  return Object.fromEntries(
    Object.keys(value).sort().map(key => [key, sortObject(value[key])]),
  )
}
