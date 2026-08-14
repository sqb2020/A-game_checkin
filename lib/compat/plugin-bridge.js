import crypto from "node:crypto"
import { normalizeMiyousheCookie } from "./genshin-adapter.js"

const PLUGIN_ID = "genshin"
const CAPABILITY = "credential.compat.export"
const EXPORT_DIRECTION = "export"

export class PluginSyncConflictError extends Error {
  constructor() {
    super("目标插件凭证已独立变更，请先执行 #导入插件登录 选择现有登录")
    this.name = "PluginSyncConflictError"
    this.code = "TARGET_CREDENTIAL_CONFLICT"
  }
}

export class PluginCompatibilityBridge {
  constructor({ store, coordinator, credentialBroker, registry, vault, transientStore, adapter }) {
    this.store = store
    this.coordinator = coordinator
    this.credentialBroker = credentialBroker
    this.registry = registry
    this.vault = vault
    this.transientStore = transientStore
    this.adapter = adapter
  }

  detect() { return this.adapter.detect() }

  async status(identity) {
    const [data, plugins] = await Promise.all([this.store.read(), this.detect()])
    const user = data.users[identity]
    const accounts = (user?.accounts ?? []).filter(item => item.communityId === "miyoushe")
    return {
      plugins,
      accounts: accounts.map(account => {
        const grant = findGrant(data, identity, account.id)
        const state = data.pluginSyncState?.[stateKey(account.id)]
        return {
          accountId: account.id,
          displayName: account.displayName,
          authorized: grant?.status === "active",
          autoSync: Boolean(state?.autoSync),
          syncStatus: state?.status ?? "never",
          lastSyncedAt: state?.lastSyncedAt ?? null,
          errorCode: state?.errorCode ?? null,
        }
      }),
    }
  }

  async grant(identity) {
    return this.store.transaction(data => {
      const accounts = miyousheAccounts(data, identity)
      if (!accounts.length) throw new Error("尚未绑定米游社统一账号")
      const now = new Date().toISOString()
      data.pluginGrants ??= {}
      for (const account of accounts) {
        const existing = findGrant(data, identity, account.id)
        const grant = existing ?? { id: crypto.randomUUID(), grantedAt: now }
        Object.assign(grant, {
          ownerIdentity: identity,
          accountId: account.id,
          pluginId: PLUGIN_ID,
          capability: CAPABILITY,
          status: "active",
          scope: { communityId: "miyoushe" },
          expiresAt: null,
          grantedAt: now,
          revokedAt: null,
          updatedAt: now,
        })
        data.pluginGrants[grant.id] = grant
      }
      return { count: accounts.length }
    })
  }

  async revoke(identity) {
    return this.store.transaction(data => {
      const now = new Date().toISOString()
      let count = 0
      for (const grant of Object.values(data.pluginGrants ?? {})) {
        if (
          grant.ownerIdentity !== identity ||
          grant.pluginId !== PLUGIN_ID ||
          grant.capability !== CAPABILITY ||
          grant.status !== "active"
        ) continue
        grant.status = "revoked"
        grant.revokedAt = now
        grant.updatedAt = now
        count += 1
      }
      for (const state of Object.values(data.pluginSyncState ?? {})) {
        if (miyousheAccounts(data, identity).some(account => account.id === state.accountId)) {
          state.autoSync = false
          state.updatedAt = now
        }
      }
      return { count }
    })
  }

  async setAutoSync(identity, enabled) {
    return this.store.transaction(data => {
      const accounts = miyousheAccounts(data, identity)
      if (!accounts.length) throw new Error("尚未绑定米游社统一账号")
      const now = new Date().toISOString()
      data.pluginSyncState ??= {}
      for (const account of accounts) {
        if (enabled && findGrant(data, identity, account.id)?.status !== "active") {
          throw new Error("请先发送 #授权 genshin 登录共享")
        }
        const key = stateKey(account.id)
        data.pluginSyncState[key] = {
          ...(data.pluginSyncState[key] ?? {}),
          accountId: account.id,
          pluginId: PLUGIN_ID,
          direction: EXPORT_DIRECTION,
          status: data.pluginSyncState[key]?.status ?? "never",
          autoSync: Boolean(enabled),
          updatedAt: now,
        }
      }
      return { count: accounts.length, enabled: Boolean(enabled) }
    })
  }

  async importUser(userContext) {
    let lock
    try {
      lock = await this.transientStore.acquireLock("sync", `import:${userContext.identity}`, 120000)
      if (!lock) throw codedError("SYNC_BUSY")
      const detected = await this.detect()
      if (!detected.genshin?.installed) throw new Error("未安装 genshin 插件")
      const credentials = await this.adapter.listCredentials(userContext.userId)
      if (!credentials.length) throw new Error("genshin 中没有可导入的米游社登录")
      const results = []
      for (const item of credentials) {
        const cookie = normalizeMiyousheCookie(item.cookie)
        const before = await this.findAccount(userContext.identity, item.externalAccountId)
        const beforeFingerprint = before ? this.accountFingerprint(before) : null
        const incomingFingerprint = this.cookieFingerprint(cookie)
        if (before && beforeFingerprint === incomingFingerprint) {
          results.push({ account: before, kind: "unchanged" })
          continue
        }
        const bound = await this.coordinator.bindAccount(userContext, "miyoushe", {
          cookie,
          deviceId: item.deviceId,
        })
        await this.recordState(bound.account.id, "import", {
          sourceFingerprint: incomingFingerprint,
          targetFingerprint: incomingFingerprint,
          status: "synced",
          lastSyncedAt: new Date().toISOString(),
          errorCode: null,
        })
        results.push({ account: bound.account, kind: before ? "updated" : "imported" })
      }
      return results
    } finally {
      if (lock) await this.transientStore.releaseLock(lock).catch(() => {})
    }
  }

  async syncUser(identity, { accountId, automatic = false, force = false } = {}) {
    const data = await this.store.read()
    const user = data.users[identity]
    if (!user) throw new Error("尚未绑定统一账号")
    const accounts = (user.accounts ?? []).filter(account =>
      account.communityId === "miyoushe" && (!accountId || account.id === accountId),
    )
    const results = []
    for (const account of accounts) {
      const grant = findGrant(data, identity, account.id)
      const state = data.pluginSyncState?.[stateKey(account.id)]
      if (grant?.status !== "active") {
        if (!automatic) results.push({ accountId: account.id, accountName: account.displayName, kind: "denied" })
        continue
      }
      if (automatic && !state?.autoSync) continue
      results.push(await this.syncAccount(user, account, state, { force: force && !automatic }))
    }
    return results
  }

  async syncAfterCredentialChange(identity, accountId) {
    try {
      return await this.syncUser(identity, { accountId, automatic: true })
    } catch {
      return []
    }
  }

  async syncAccount(user, account, previousState, { force = false } = {}) {
    let lock
    try {
      lock = await this.transientStore.acquireLock("sync", account.id, 120000)
      if (!lock) return { accountId: account.id, accountName: account.displayName, kind: "busy" }
      const access = this.credentialBroker.request({
        requester: "A-game-checkin:compat-bridge",
        account,
        capability: CAPABILITY,
      })
      const cookie = normalizeMiyousheCookie(access.credential.cookie)
      const credential = { cookie, deviceId: access.credential.deviceId }
      const profile = await this.registry.get("miyoushe").validateCredential(credential)
      if (String(profile.externalAccountId) !== String(account.externalAccountId)) {
        throw codedError("SOURCE_ACCOUNT_MISMATCH")
      }
      const sourceFingerprint = this.cookieFingerprint(cookie)
      const target = await this.adapter.getCredential(user.userId, account.externalAccountId)
      const targetFingerprint = target ? this.cookieFingerprint(target.cookie) : null
      if (
        targetFingerprint &&
        targetFingerprint !== sourceFingerprint &&
        targetFingerprint !== previousState?.targetFingerprint &&
        !force
      ) {
        throw new PluginSyncConflictError()
      }
      if (targetFingerprint !== sourceFingerprint) {
        await this.adapter.upsertCredential(user.userId, {
          externalAccountId: account.externalAccountId,
          cookie,
          deviceId: credential.deviceId,
        })
      }
      const now = new Date().toISOString()
      await this.recordState(account.id, EXPORT_DIRECTION, {
        sourceFingerprint,
        targetFingerprint: sourceFingerprint,
        status: "synced",
        lastSyncedAt: now,
        errorCode: null,
      })
      return {
        accountId: account.id,
        accountName: account.displayName,
        kind: targetFingerprint === sourceFingerprint ? "unchanged" : "synced",
      }
    } catch (error) {
      const errorCode = safeErrorCode(error)
      await this.recordState(account.id, EXPORT_DIRECTION, {
        status: errorCode === "TARGET_CREDENTIAL_CONFLICT" ? "conflict" : "failed",
        errorCode,
      }).catch(() => {})
      return { accountId: account.id, accountName: account.displayName, kind: "failed", errorCode }
    } finally {
      if (lock) await this.transientStore.releaseLock(lock).catch(() => {})
    }
  }

  async recordState(accountId, direction, patch) {
    return this.store.transaction(data => {
      data.pluginSyncState ??= {}
      const key = stateKey(accountId, direction)
      data.pluginSyncState[key] = {
        ...(data.pluginSyncState[key] ?? {}),
        accountId,
        pluginId: PLUGIN_ID,
        direction,
        status: "never",
        autoSync: false,
        ...patch,
        updatedAt: new Date().toISOString(),
      }
    })
  }

  async findAccount(identity, externalAccountId) {
    const data = await this.store.read()
    return miyousheAccounts(data, identity)
      .find(account => String(account.externalAccountId) === String(externalAccountId)) ?? null
  }

  accountFingerprint(account) {
    const access = this.credentialBroker.request({
      requester: "A-game-checkin:compat-bridge",
      account,
      capability: CAPABILITY,
    })
    return this.cookieFingerprint(access.credential.cookie)
  }

  cookieFingerprint(cookie) {
    return this.vault.fingerprint({ cookie: normalizeMiyousheCookie(cookie) })
  }
}

function miyousheAccounts(data, identity) {
  return (data.users?.[identity]?.accounts ?? []).filter(item => item.communityId === "miyoushe")
}

function findGrant(data, identity, accountId) {
  return Object.values(data.pluginGrants ?? {}).find(grant =>
    grant.ownerIdentity === identity &&
    grant.accountId === accountId &&
    grant.pluginId === PLUGIN_ID &&
    grant.capability === CAPABILITY,
  )
}

function stateKey(accountId, direction = EXPORT_DIRECTION) {
  return `${accountId}:${PLUGIN_ID}:${direction}`
}

function safeErrorCode(error) {
  const code = String(error?.code ?? error?.message ?? "SYNC_FAILED")
  return /^[A-Z][A-Z0-9_]{2,64}$/.test(code) ? code : "SYNC_FAILED"
}

function codedError(code) {
  const error = new Error(code)
  error.code = code
  return error
}

export { CAPABILITY as COMPAT_EXPORT_CAPABILITY, PLUGIN_ID as GENSHIN_PLUGIN_ID }
