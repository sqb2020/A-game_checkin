export const SQLITE_MIGRATIONS = Object.freeze([
  Object.freeze({
    version: 1,
    name: "create_foundation_metadata",
    statements: Object.freeze([
      `CREATE TABLE app_metadata (
        key TEXT PRIMARY KEY NOT NULL,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `INSERT INTO app_metadata (key, value, updated_at)
       VALUES ('storage_format', 'foundation-v1', CURRENT_TIMESTAMP)`,
    ]),
  }),
  Object.freeze({
    version: 2,
    name: "create_account_business_tables",
    statements: Object.freeze([
      `CREATE TABLE users (
        identity TEXT PRIMARY KEY NOT NULL,
        user_id TEXT NOT NULL,
        bot_id TEXT NOT NULL DEFAULT '',
        ordinal INTEGER NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT,
        updated_at TEXT
      )`,
      `CREATE TABLE community_accounts (
        id TEXT PRIMARY KEY NOT NULL,
        owner_identity TEXT NOT NULL REFERENCES users(identity) ON DELETE CASCADE,
        community_id TEXT NOT NULL,
        external_account_id TEXT NOT NULL,
        display_name TEXT NOT NULL,
        credential_status TEXT NOT NULL,
        ordinal INTEGER NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT,
        updated_at TEXT,
        UNIQUE(owner_identity, community_id, external_account_id)
      )`,
      `CREATE TABLE credential_bundles (
        account_id TEXT NOT NULL REFERENCES community_accounts(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        ciphertext TEXT NOT NULL,
        status TEXT NOT NULL,
        format_version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT,
        updated_at TEXT,
        PRIMARY KEY(account_id, kind)
      )`,
      `CREATE TABLE checkin_targets (
        id TEXT PRIMARY KEY NOT NULL,
        account_id TEXT NOT NULL REFERENCES community_accounts(id) ON DELETE CASCADE,
        external_id TEXT NOT NULL,
        display_name TEXT NOT NULL,
        business_timezone TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        ordinal INTEGER NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        payload_json TEXT NOT NULL DEFAULT '{}',
        UNIQUE(account_id, external_id)
      )`,
      `CREATE TABLE checkin_attempts (
        id TEXT PRIMARY KEY NOT NULL,
        owner_identity TEXT,
        community_id TEXT,
        account_id TEXT,
        account_name TEXT,
        target_id TEXT NOT NULL,
        target_name TEXT,
        business_date TEXT NOT NULL,
        trigger TEXT,
        attempt_no INTEGER,
        result_kind TEXT NOT NULL,
        reason TEXT,
        started_at TEXT,
        finished_at TEXT NOT NULL,
        duration_ms INTEGER,
        ordinal INTEGER NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '{}'
      )`,
      `CREATE INDEX checkin_attempts_target_date
       ON checkin_attempts(target_id, business_date)`,
      `CREATE INDEX checkin_attempts_owner_date
       ON checkin_attempts(owner_identity, business_date)`,
      `CREATE TABLE checkin_rewards (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        attempt_id TEXT NOT NULL REFERENCES checkin_attempts(id) ON DELETE CASCADE,
        ordinal INTEGER NOT NULL,
        name TEXT NOT NULL,
        count_value TEXT,
        icon TEXT,
        payload_json TEXT NOT NULL DEFAULT '{}'
      )`,
      `CREATE TABLE code_subscriptions (
        owner_identity TEXT NOT NULL REFERENCES users(identity) ON DELETE CASCADE,
        game_key TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT,
        payload_json TEXT NOT NULL DEFAULT '{}',
        PRIMARY KEY(owner_identity, game_key)
      )`,
      `CREATE TABLE redemption_codes (
        id TEXT PRIMARY KEY NOT NULL,
        game_key TEXT,
        game_name TEXT,
        code TEXT,
        expires_at TEXT,
        first_seen_at TEXT,
        last_seen_at TEXT,
        ordinal INTEGER NOT NULL,
        payload_json TEXT NOT NULL
      )`,
      `CREATE TABLE code_deliveries (
        delivery_key TEXT PRIMARY KEY NOT NULL,
        owner_identity TEXT,
        code_id TEXT,
        delivered_at TEXT,
        ordinal INTEGER NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '{}'
      )`,
    ]),
  }),
  Object.freeze({
    version: 3,
    name: "extend_credential_bundle_metadata",
    statements: Object.freeze([
      "ALTER TABLE credential_bundles ADD COLUMN key_id TEXT",
      "ALTER TABLE credential_bundles ADD COLUMN fingerprint TEXT",
      "ALTER TABLE credential_bundles ADD COLUMN expires_at TEXT",
      "ALTER TABLE credential_bundles ADD COLUMN last_validated_at TEXT",
      "ALTER TABLE credential_bundles ADD COLUMN revision INTEGER NOT NULL DEFAULT 1",
      "CREATE INDEX credential_bundles_fingerprint ON credential_bundles(fingerprint)",
    ]),
  }),
  Object.freeze({
    version: 4,
    name: "create_plugin_compatibility_tables",
    statements: Object.freeze([
      `CREATE TABLE plugin_grants (
        id TEXT PRIMARY KEY NOT NULL,
        owner_identity TEXT NOT NULL REFERENCES users(identity) ON DELETE CASCADE,
        account_id TEXT NOT NULL REFERENCES community_accounts(id) ON DELETE CASCADE,
        plugin_id TEXT NOT NULL,
        capability TEXT NOT NULL,
        status TEXT NOT NULL,
        scope_json TEXT NOT NULL DEFAULT '{}',
        expires_at TEXT,
        granted_at TEXT NOT NULL,
        revoked_at TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE(account_id, plugin_id, capability)
      )`,
      `CREATE TABLE plugin_sync_state (
        account_id TEXT NOT NULL REFERENCES community_accounts(id) ON DELETE CASCADE,
        plugin_id TEXT NOT NULL,
        direction TEXT NOT NULL,
        source_fingerprint TEXT,
        target_fingerprint TEXT,
        status TEXT NOT NULL,
        auto_sync INTEGER NOT NULL DEFAULT 0,
        last_synced_at TEXT,
        error_code TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY(account_id, plugin_id, direction)
      )`,
      "CREATE INDEX plugin_grants_owner ON plugin_grants(owner_identity, status)",
      "CREATE INDEX plugin_sync_state_status ON plugin_sync_state(plugin_id, status)",
    ]),
  }),
])
