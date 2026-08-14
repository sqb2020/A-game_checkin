import { composeCredential, splitCredential } from "./credential-packages.js"

const CAPABILITIES = Object.freeze({
  "account.profile.read": { required: ["basic"], optional: ["device"] },
  "game.roles.read": { required: ["basic"], optional: ["device", "refresh"] },
  "game.record.read": { required: ["basic"], optional: ["device"] },
  "checkin.execute": { required: ["basic"], optional: ["device", "refresh"] },
  "device.identity.use": { required: ["device"], optional: [] },
  "authkey.issue": { required: ["advanced"], optional: ["device"] },
  "credential.refresh": { required: ["refresh"], optional: ["basic", "device"] },
  "credential.compat.export": { required: ["basic"], optional: ["device"] },
})

export class CredentialCapabilityError extends Error {
  constructor(message, code = "CREDENTIAL_CAPABILITY_DENIED") {
    super(message)
    this.code = code
  }
}

export class CredentialBroker {
  constructor({ vault }) {
    this.vault = vault
  }

  seal(account, credential, { status = "valid", validatedAt = new Date().toISOString() } = {}) {
    const plaintextPackages = splitCredential(account.communityId, credential)
    const bundles = { ...(account.credentialBundles ?? {}) }
    for (const [kind, value] of Object.entries(plaintextPackages)) {
      const context = this.context(account, kind, 2)
      const previous = bundles[kind]
      const ciphertext = this.vault.encrypt(value, context)
      bundles[kind] = {
        ciphertext,
        status,
        formatVersion: 2,
        keyId: this.vault.metadata(ciphertext).keyId,
        fingerprint: this.vault.fingerprint(value),
        expiresAt: previous?.expiresAt ?? null,
        lastValidatedAt: validatedAt,
        revision: Number(previous?.revision ?? 0) + 1,
        createdAt: previous?.createdAt ?? validatedAt,
        updatedAt: validatedAt,
      }
    }
    return bundles
  }

  request({ requester, account, capability }) {
    if (!["A-game-checkin", "A-game-checkin:compat-bridge"].includes(requester)) {
      throw new CredentialCapabilityError("当前阶段只允许 A-game-checkin 内部调用")
    }
    const rule = CAPABILITIES[capability]
    if (!rule) throw new CredentialCapabilityError(`未知凭证能力：${capability}`)

    const available = { ...(account.credentialBundles ?? {}) }
    if (!available.basic && account.credential) {
      available.basic = {
        ciphertext: account.credential,
        status: account.credentialStatus ?? "unknown",
        formatVersion: 1,
        revision: 1,
      }
    }
    for (const kind of rule.required) {
      if (!available[kind]) {
        throw new CredentialCapabilityError(
          `账号缺少 ${kind} 权限包，无法使用 ${capability}`,
          "CREDENTIAL_PACKAGE_MISSING",
        )
      }
      if (["expired", "revoked"].includes(available[kind].status)) {
        throw new CredentialCapabilityError(
          `${kind} 权限包已${available[kind].status === "expired" ? "失效" : "撤销"}`,
          "CREDENTIAL_PACKAGE_UNAVAILABLE",
        )
      }
    }

    if (available.basic?.formatVersion === 1) {
      const legacy = this.vault.decrypt(available.basic.ciphertext)
      const upgradedBundles = this.seal(account, legacy, {
        status: available.basic.status ?? "valid",
      })
      return {
        credential: composeCredential(
          account.communityId,
          this.decryptPackages(account, upgradedBundles, rule),
        ),
        upgradedBundles,
      }
    }

    return {
      credential: composeCredential(
        account.communityId,
        this.decryptPackages(account, available, rule),
      ),
      upgradedBundles: null,
    }
  }

  decryptPackages(account, bundles, rule) {
    const values = {}
    for (const kind of [...rule.required, ...rule.optional]) {
      const bundle = bundles[kind]
      if (!bundle || ["expired", "revoked"].includes(bundle.status)) continue
      values[kind] = this.vault.decrypt(
        bundle.ciphertext,
        this.context(account, kind, bundle.formatVersion),
      )
    }
    return values
  }

  context(account, kind, formatVersion) {
    return {
      accountId: account.id,
      communityId: account.communityId,
      kind,
      formatVersion,
    }
  }
}

export { CAPABILITIES }
