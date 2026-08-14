import { QueryTypes } from "sequelize"
import { AccountRepository } from "../repository.js"

const EMPTY_DATA = Object.freeze({
  version: 1,
  users: {},
  attempts: [],
  redemptionCodes: {},
  codeDeliveries: {},
  pluginGrants: {},
  pluginSyncState: {},
})

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

export function normalizeAccountData(input = {}) {
  const source = clone(input)
  const users = source.users && typeof source.users === "object" ? source.users : {}
  for (const [identity, user] of Object.entries(users)) {
    user.identity ??= identity
    user.accounts = Array.isArray(user.accounts) ? user.accounts : []
    user.codeSubscriptions ??= {}
    for (const account of user.accounts) {
      account.targets = Array.isArray(account.targets) ? account.targets : []
      for (const target of account.targets) {
        target.metadata ??= {}
        target.subscription = {
          ...(target.subscription ?? {}),
          enabled: Boolean(target.subscription?.enabled),
        }
      }
    }
  }
  const accountOwners = new Map(
    Object.entries(users).flatMap(([identity, user]) =>
      (user.accounts ?? []).map(account => [account.id, identity]),
    ),
  )
  const attempts = Array.isArray(source.attempts) ? source.attempts : []
  for (const attempt of attempts) {
    if (!attempt.rewards && attempt.reward) attempt.rewards = [attempt.reward]
    if (Array.isArray(attempt.rewards) && attempt.rewards.length === 0) delete attempt.rewards
    delete attempt.reward
  }
  return {
    version: Number(source.version) || 1,
    users,
    attempts,
    redemptionCodes:
      source.redemptionCodes && typeof source.redemptionCodes === "object"
        ? source.redemptionCodes
        : {},
    codeDeliveries:
      source.codeDeliveries && typeof source.codeDeliveries === "object"
        ? source.codeDeliveries
        : {},
    pluginGrants: Object.fromEntries(
      Object.entries(
        source.pluginGrants && typeof source.pluginGrants === "object"
          ? source.pluginGrants
          : {},
      ).filter(([, grant]) => accountOwners.get(grant.accountId) === grant.ownerIdentity),
    ),
    pluginSyncState: Object.fromEntries(
      Object.entries(
        source.pluginSyncState && typeof source.pluginSyncState === "object"
          ? source.pluginSyncState
          : {},
      ).filter(([, state]) => accountOwners.has(state.accountId)),
    ),
  }
}

function omit(value, keys) {
  const result = { ...value }
  for (const key of keys) delete result[key]
  return result
}

function json(value) {
  return JSON.stringify(value ?? {})
}

function parse(value, fallback = {}) {
  if (!value) return clone(fallback)
  return JSON.parse(value)
}

function nullable(value) {
  return value === undefined ? null : value
}

async function insert(sequelize, sql, replacements, transaction) {
  await sequelize.query(sql, { replacements, transaction })
}

export class SqliteAccountRepository extends AccountRepository {
  constructor(database) {
    super()
    this.database = database
    this.queue = Promise.resolve()
  }

  async read(options = {}) {
    await this.database.initialize()
    return this.readSnapshot(options.transaction)
  }

  async transaction(mutator) {
    const operation = this.queue.then(async () => {
      await this.database.initialize()
      return this.database.sequelize.transaction(async transaction => {
        const data = await this.readSnapshot(transaction)
        const result = await mutator(data)
        await this.replaceSnapshot(data, transaction)
        return result
      })
    })
    this.queue = operation.catch(() => {})
    return operation
  }

  async readSnapshot(transaction) {
    const query = (sql, options = {}) => this.database.sequelize.query(sql, {
      type: QueryTypes.SELECT,
      transaction,
      ...options,
    })
    const metadata = await query(
      "SELECT value FROM app_metadata WHERE key = 'legacy_data_version'",
    )
    const data = clone(EMPTY_DATA)
    data.version = Number(metadata[0]?.value) || 1

    const users = await query("SELECT * FROM users ORDER BY ordinal")
    for (const row of users) {
      data.users[row.identity] = {
        ...parse(row.payload_json),
        identity: row.identity,
        userId: row.user_id,
        botId: row.bot_id,
        accounts: [],
        codeSubscriptions: {},
      }
    }

    const accounts = await query("SELECT * FROM community_accounts ORDER BY owner_identity, ordinal")
    const credentials = new Map(
      (await query("SELECT * FROM credential_bundles ORDER BY account_id, kind"))
        .reduce((map, row) => {
          const packages = map.get(row.account_id) ?? {}
          packages[row.kind] = {
            ciphertext: row.ciphertext,
            status: row.status,
            formatVersion: Number(row.format_version),
            keyId: row.key_id,
            fingerprint: row.fingerprint,
            expiresAt: row.expires_at,
            lastValidatedAt: row.last_validated_at,
            revision: Number(row.revision),
          }
          map.set(row.account_id, packages)
          return map
        }, new Map()),
    )
    const accountById = new Map()
    for (const row of accounts) {
      const credentialBundles = credentials.get(row.id) ?? {}
      const basic = credentialBundles.basic
      const account = {
        ...parse(row.payload_json),
        id: row.id,
        communityId: row.community_id,
        externalAccountId: row.external_account_id,
        displayName: row.display_name,
        credentialStatus: row.credential_status,
        credential: basic?.ciphertext,
        credentialBundles,
        targets: [],
        ...(row.created_at ? { createdAt: row.created_at } : {}),
        ...(row.updated_at ? { updatedAt: row.updated_at } : {}),
      }
      data.users[row.owner_identity]?.accounts.push(account)
      accountById.set(row.id, account)
    }

    const targets = await query("SELECT * FROM checkin_targets ORDER BY account_id, ordinal")
    for (const row of targets) {
      accountById.get(row.account_id)?.targets.push({
        ...parse(row.payload_json),
        id: row.id,
        externalId: row.external_id,
        displayName: row.display_name,
        businessTimezone: row.business_timezone,
        metadata: parse(row.metadata_json),
        subscription: {
          ...(parse(row.payload_json).subscription ?? {}),
          enabled: Boolean(row.enabled),
        },
      })
    }

    const subscriptions = await query("SELECT * FROM code_subscriptions ORDER BY owner_identity, game_key")
    for (const row of subscriptions) {
      const user = data.users[row.owner_identity]
      if (!user) continue
      user.codeSubscriptions[row.game_key] = {
        ...parse(row.payload_json),
        enabled: Boolean(row.enabled),
        ...(row.created_at ? { createdAt: row.created_at } : {}),
      }
    }

    const attempts = await query("SELECT * FROM checkin_attempts ORDER BY ordinal")
    const rewards = await query("SELECT * FROM checkin_rewards ORDER BY attempt_id, ordinal")
    const rewardsByAttempt = new Map()
    for (const row of rewards) {
      const list = rewardsByAttempt.get(row.attempt_id) ?? []
      list.push({
        ...parse(row.payload_json),
        name: row.name,
        ...(row.count_value !== null ? { count: JSON.parse(row.count_value) } : {}),
        ...(row.icon ? { icon: row.icon } : {}),
      })
      rewardsByAttempt.set(row.attempt_id, list)
    }
    data.attempts = attempts.map(row => ({
      ...parse(row.payload_json),
      id: row.id,
      ...(row.owner_identity ? { ownerIdentity: row.owner_identity } : {}),
      ...(row.community_id ? { communityId: row.community_id } : {}),
      ...(row.account_id ? { accountId: row.account_id } : {}),
      ...(row.account_name ? { accountName: row.account_name } : {}),
      targetId: row.target_id,
      ...(row.target_name ? { targetName: row.target_name } : {}),
      businessDate: row.business_date,
      ...(row.trigger ? { trigger: row.trigger } : {}),
      ...(row.attempt_no !== null ? { attemptNo: row.attempt_no } : {}),
      resultKind: row.result_kind,
      ...(row.reason ? { reason: row.reason } : {}),
      ...(rewardsByAttempt.has(row.id) ? { rewards: rewardsByAttempt.get(row.id) } : {}),
      ...(row.started_at ? { startedAt: row.started_at } : {}),
      finishedAt: row.finished_at,
      ...(row.duration_ms !== null ? { durationMs: row.duration_ms } : {}),
    }))

    const codes = await query("SELECT * FROM redemption_codes ORDER BY ordinal")
    for (const row of codes) data.redemptionCodes[row.id] = parse(row.payload_json)
    const deliveries = await query("SELECT * FROM code_deliveries ORDER BY ordinal")
    for (const row of deliveries) data.codeDeliveries[row.delivery_key] = parse(row.payload_json)
    const grants = await query("SELECT * FROM plugin_grants ORDER BY granted_at, id")
    for (const row of grants) data.pluginGrants[row.id] = {
      id: row.id,
      ownerIdentity: row.owner_identity,
      accountId: row.account_id,
      pluginId: row.plugin_id,
      capability: row.capability,
      status: row.status,
      scope: parse(row.scope_json),
      expiresAt: row.expires_at,
      grantedAt: row.granted_at,
      revokedAt: row.revoked_at,
      updatedAt: row.updated_at,
    }
    const syncStates = await query("SELECT * FROM plugin_sync_state ORDER BY account_id, plugin_id, direction")
    for (const row of syncStates) {
      const key = `${row.account_id}:${row.plugin_id}:${row.direction}`
      data.pluginSyncState[key] = {
        accountId: row.account_id,
        pluginId: row.plugin_id,
        direction: row.direction,
        sourceFingerprint: row.source_fingerprint,
        targetFingerprint: row.target_fingerprint,
        status: row.status,
        autoSync: Boolean(row.auto_sync),
        lastSyncedAt: row.last_synced_at,
        errorCode: row.error_code,
        updatedAt: row.updated_at,
      }
    }
    return data
  }

  async replaceSnapshot(input, transaction, { activate = false } = {}) {
    const data = normalizeAccountData(input)
    const sequelize = this.database.sequelize
    for (const table of [
      "plugin_sync_state",
      "plugin_grants",
      "checkin_rewards",
      "checkin_attempts",
      "checkin_targets",
      "credential_bundles",
      "community_accounts",
      "code_subscriptions",
      "code_deliveries",
      "redemption_codes",
      "users",
    ]) await sequelize.query(`DELETE FROM ${table}`, { transaction })

    let userOrdinal = 0
    for (const [identity, sourceUser] of Object.entries(data.users)) {
      const user = { ...sourceUser, identity }
      await insert(sequelize,
        `INSERT INTO users
         (identity, user_id, bot_id, ordinal, payload_json, created_at, updated_at)
         VALUES (:identity, :userId, :botId, :ordinal, :payload, :createdAt, :updatedAt)`,
        {
          identity,
          userId: String(user.userId ?? ""),
          botId: String(user.botId ?? ""),
          ordinal: userOrdinal++,
          payload: json(omit(user, ["identity", "userId", "botId", "accounts", "codeSubscriptions"])),
          createdAt: nullable(user.createdAt),
          updatedAt: nullable(user.updatedAt),
        }, transaction)

      let accountOrdinal = 0
      for (const account of user.accounts ?? []) {
        await insert(sequelize,
          `INSERT INTO community_accounts
           (id, owner_identity, community_id, external_account_id, display_name,
            credential_status, ordinal, payload_json, created_at, updated_at)
           VALUES (:id, :owner, :community, :external, :display, :status,
                   :ordinal, :payload, :createdAt, :updatedAt)`,
          {
            id: account.id,
            owner: identity,
            community: account.communityId,
            external: String(account.externalAccountId ?? ""),
            display: String(account.displayName ?? ""),
            status: account.credentialStatus ?? "unknown",
            ordinal: accountOrdinal++,
            payload: json(omit(account, [
              "id", "communityId", "externalAccountId", "displayName",
              "credentialStatus", "credential", "credentialBundles", "targets", "createdAt", "updatedAt",
            ])),
            createdAt: nullable(account.createdAt),
            updatedAt: nullable(account.updatedAt),
          }, transaction)
        const credentialBundles = Object.keys(account.credentialBundles ?? {}).length
          ? account.credentialBundles
          : account.credential
            ? { basic: {
                ciphertext: account.credential,
                status: account.credentialStatus ?? "unknown",
                formatVersion: 1,
                revision: 1,
              } }
            : {}
        for (const [kind, bundle] of Object.entries(credentialBundles)) {
          await insert(sequelize,
            `INSERT INTO credential_bundles
             (account_id, kind, ciphertext, status, format_version, key_id,
              fingerprint, expires_at, last_validated_at, revision, created_at, updated_at)
             VALUES (:accountId, :kind, :ciphertext, :status, :formatVersion, :keyId,
                     :fingerprint, :expiresAt, :lastValidatedAt, :revision, :createdAt, :updatedAt)`,
            {
              accountId: account.id,
              kind,
              ciphertext: bundle.ciphertext,
              status: bundle.status ?? account.credentialStatus ?? "unknown",
              formatVersion: Number(bundle.formatVersion) || 1,
              keyId: nullable(bundle.keyId),
              fingerprint: nullable(bundle.fingerprint),
              expiresAt: nullable(bundle.expiresAt),
              lastValidatedAt: nullable(bundle.lastValidatedAt),
              revision: Number(bundle.revision) || 1,
              createdAt: nullable(bundle.createdAt ?? account.createdAt),
              updatedAt: nullable(bundle.updatedAt ?? account.updatedAt),
            }, transaction)
        }
        let targetOrdinal = 0
        for (const target of account.targets ?? []) {
          await insert(sequelize,
            `INSERT INTO checkin_targets
             (id, account_id, external_id, display_name, business_timezone,
              enabled, ordinal, metadata_json, payload_json)
             VALUES (:id, :accountId, :external, :display, :timezone,
                     :enabled, :ordinal, :metadata, :payload)`,
            {
              id: target.id,
              accountId: account.id,
              external: target.externalId,
              display: target.displayName,
              timezone: target.businessTimezone ?? "Asia/Shanghai",
              enabled: target.subscription?.enabled ? 1 : 0,
              ordinal: targetOrdinal++,
              metadata: json(target.metadata),
              payload: json(omit(target, [
                "id", "externalId", "displayName", "businessTimezone", "metadata",
              ])),
            }, transaction)
        }
      }

      for (const [gameKey, subscription] of Object.entries(user.codeSubscriptions ?? {})) {
        await insert(sequelize,
          `INSERT INTO code_subscriptions
           (owner_identity, game_key, enabled, created_at, payload_json)
           VALUES (:owner, :gameKey, :enabled, :createdAt, :payload)`,
          {
            owner: identity,
            gameKey,
            enabled: subscription?.enabled ? 1 : 0,
            createdAt: nullable(subscription?.createdAt),
            payload: json(omit(subscription ?? {}, ["enabled", "createdAt"])),
          }, transaction)
      }
    }

    let attemptOrdinal = 0
    for (const attempt of data.attempts) {
      await insert(sequelize,
        `INSERT INTO checkin_attempts
         (id, owner_identity, community_id, account_id, account_name, target_id,
          target_name, business_date, trigger, attempt_no, result_kind, reason,
          started_at, finished_at, duration_ms, ordinal, payload_json)
         VALUES (:id, :owner, :community, :accountId, :accountName, :targetId,
                 :targetName, :businessDate, :trigger, :attemptNo, :resultKind,
                 :reason, :startedAt, :finishedAt, :durationMs, :ordinal, :payload)`,
        {
          id: attempt.id,
          owner: nullable(attempt.ownerIdentity),
          community: nullable(attempt.communityId),
          accountId: nullable(attempt.accountId),
          accountName: nullable(attempt.accountName),
          targetId: attempt.targetId,
          targetName: nullable(attempt.targetName),
          businessDate: attempt.businessDate,
          trigger: nullable(attempt.trigger),
          attemptNo: nullable(attempt.attemptNo),
          resultKind: attempt.resultKind,
          reason: nullable(attempt.reason),
          startedAt: nullable(attempt.startedAt),
          finishedAt: attempt.finishedAt,
          durationMs: nullable(attempt.durationMs),
          ordinal: attemptOrdinal++,
          payload: json(omit(attempt, [
            "id", "ownerIdentity", "communityId", "accountId", "accountName",
            "targetId", "targetName", "businessDate", "trigger", "attemptNo",
            "resultKind", "reason", "rewards", "reward", "startedAt", "finishedAt",
            "durationMs",
          ])),
        }, transaction)
      const rewards = attempt.rewards ?? (attempt.reward ? [attempt.reward] : [])
      for (const [ordinal, reward] of rewards.entries()) {
        if (!reward?.name) continue
        await insert(sequelize,
          `INSERT INTO checkin_rewards
           (attempt_id, ordinal, name, count_value, icon, payload_json)
           VALUES (:attemptId, :ordinal, :name, :count, :icon, :payload)`,
          {
            attemptId: attempt.id,
            ordinal,
            name: reward.name,
            count: reward.count === undefined ? null : JSON.stringify(reward.count),
            icon: nullable(reward.icon),
            payload: json(omit(reward, ["name", "count", "icon"])),
          }, transaction)
      }
    }

    let codeOrdinal = 0
    for (const [id, code] of Object.entries(data.redemptionCodes)) {
      await insert(sequelize,
        `INSERT INTO redemption_codes
         (id, game_key, game_name, code, expires_at, first_seen_at, last_seen_at,
          ordinal, payload_json)
         VALUES (:id, :gameKey, :gameName, :code, :expiresAt, :firstSeenAt,
                 :lastSeenAt, :ordinal, :payload)`,
        {
          id,
          gameKey: nullable(code.gameKey),
          gameName: nullable(code.gameName),
          code: nullable(code.code),
          expiresAt: nullable(code.expiresAt),
          firstSeenAt: nullable(code.firstSeenAt),
          lastSeenAt: nullable(code.lastSeenAt),
          ordinal: codeOrdinal++,
          payload: json({ ...code, id: code.id ?? id }),
        }, transaction)
    }
    let deliveryOrdinal = 0
    for (const [key, delivery] of Object.entries(data.codeDeliveries)) {
      const separator = key.indexOf(":")
      await insert(sequelize,
        `INSERT INTO code_deliveries
         (delivery_key, owner_identity, code_id, delivered_at, ordinal, payload_json)
         VALUES (:key, :owner, :codeId, :deliveredAt, :ordinal, :payload)`,
        {
          key,
          owner: separator >= 0 ? key.slice(0, separator) : null,
          codeId: separator >= 0 ? key.slice(separator + 1) : null,
          deliveredAt: nullable(delivery.deliveredAt),
          ordinal: deliveryOrdinal++,
          payload: json(delivery),
        }, transaction)
    }

    for (const grant of Object.values(data.pluginGrants)) {
      await insert(sequelize,
        `INSERT INTO plugin_grants
         (id, owner_identity, account_id, plugin_id, capability, status,
          scope_json, expires_at, granted_at, revoked_at, updated_at)
         VALUES (:id, :owner, :accountId, :pluginId, :capability, :status,
                 :scope, :expiresAt, :grantedAt, :revokedAt, :updatedAt)`,
        {
          id: grant.id,
          owner: grant.ownerIdentity,
          accountId: grant.accountId,
          pluginId: grant.pluginId,
          capability: grant.capability,
          status: grant.status,
          scope: json(grant.scope),
          expiresAt: nullable(grant.expiresAt),
          grantedAt: grant.grantedAt,
          revokedAt: nullable(grant.revokedAt),
          updatedAt: grant.updatedAt,
        }, transaction)
    }

    for (const state of Object.values(data.pluginSyncState)) {
      await insert(sequelize,
        `INSERT INTO plugin_sync_state
         (account_id, plugin_id, direction, source_fingerprint,
          target_fingerprint, status, auto_sync, last_synced_at,
          error_code, updated_at)
         VALUES (:accountId, :pluginId, :direction, :sourceFingerprint,
                 :targetFingerprint, :status, :autoSync, :lastSyncedAt,
                 :errorCode, :updatedAt)`,
        {
          accountId: state.accountId,
          pluginId: state.pluginId,
          direction: state.direction,
          sourceFingerprint: nullable(state.sourceFingerprint),
          targetFingerprint: nullable(state.targetFingerprint),
          status: state.status,
          autoSync: state.autoSync ? 1 : 0,
          lastSyncedAt: nullable(state.lastSyncedAt),
          errorCode: nullable(state.errorCode),
          updatedAt: state.updatedAt,
        }, transaction)
    }

    await sequelize.query(
      `INSERT INTO app_metadata (key, value, updated_at)
       VALUES ('legacy_data_version', :version, CURRENT_TIMESTAMP)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      { replacements: { version: String(data.version) }, transaction },
    )
    if (activate) {
      await sequelize.query(
        `INSERT INTO app_metadata (key, value, updated_at)
         VALUES ('active_repository', 'sqlite-v1', CURRENT_TIMESTAMP)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        { transaction },
      )
    }
  }

  async healthCheck() {
    return this.database.healthCheck()
  }

  async close() {
    return this.database.close()
  }
}
