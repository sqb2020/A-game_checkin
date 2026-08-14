import path from "node:path"
import { config, rootDir } from "./config.js"
import { MiyousheAdapter } from "./communities/miyoushe/index.js"
import { KuroAdapter } from "./communities/kuro/index.js"
import { CommunityRegistry } from "./communities/registry.js"
import { SklandAdapter } from "./communities/skland/index.js"
import { TaygedoAdapter } from "./communities/taygedo/index.js"
import { CredentialBroker } from "./accounts/credential-broker.js"
import { LoginService } from "./accounts/login-service.js"
import { CheckinCoordinator } from "./core/coordinator.js"
import { MiyousheLiveCodeSource } from "./codes/miyoushe-live.js"
import { KuroOfficialCodeSource } from "./codes/kuro-official.js"
import { SklandOfficialCodeSource } from "./codes/skland-official.js"
import { TaygedoOfficialCodeSource } from "./codes/taygedo-official.js"
import { CodeSourceRouter } from "./codes/source-router.js"
import { CodeSubscriptionService } from "./codes/subscription-service.js"
import { JsonStore } from "./persistence/json-store.js"
import { assertAccountRepository } from "./persistence/repository.js"
import { SwitchingAccountRepository } from "./persistence/sqlite/bootstrap.js"
import { createAccountDatabase } from "./persistence/sqlite/index.js"
import { CredentialVault } from "./secrets/vault.js"
import { RedisTransientStore } from "./transient/redis-store.js"
import { GenshinCompatibilityAdapter } from "./compat/genshin-adapter.js"
import { PluginCompatibilityBridge } from "./compat/plugin-bridge.js"

const registry = new CommunityRegistry()

if (config.communities.miyoushe?.enabled) {
  registry.register(
    new MiyousheAdapter({
      timeoutMs: config.communities.miyoushe.requestTimeoutMs,
    }),
  )
}

if (config.communities.skland?.enabled) {
  registry.register(
    new SklandAdapter({
      timeoutMs: config.communities.skland.requestTimeoutMs,
    }),
  )
}

if (config.communities.kuro?.enabled) {
  registry.register(
    new KuroAdapter({
      timeoutMs: config.communities.kuro.requestTimeoutMs,
    }),
  )
}

if (config.communities.taygedo?.enabled) {
  registry.register(
    new TaygedoAdapter({
      timeoutMs: config.communities.taygedo.requestTimeoutMs,
    }),
  )
}

const legacyJsonPath = path.join(rootDir, "data", "accounts.json")
const legacyJsonStore = new JsonStore(legacyJsonPath)
const accountDatabase = createAccountDatabase()
const store = assertAccountRepository(new SwitchingAccountRepository({
  jsonStore: legacyJsonStore,
  database: accountDatabase,
  jsonPath: legacyJsonPath,
  backupDirectory: path.join(rootDir, "data", "backups", "json"),
  markerPath: path.join(rootDir, "data", ".sqlite-active"),
}))
const accountDatabaseReady = store.ready.then(result => {
  if (!result.ok) {
    globalThis.logger?.error?.(
      `[A-game-checkin] 持久层初始化失败：${result.errorCode}`,
    )
  } else if (result.markerPending) {
    globalThis.logger?.error?.(
      "[A-game-checkin] SQLite 已切换，但外部切换标记写入失败；当前仍安全使用 SQLite",
    )
  } else if (result.migrated) {
    globalThis.logger?.mark?.("[A-game-checkin] 账号数据已安全迁移至 SQLite")
  }
  return result
})
const vault = new CredentialVault()
const transientStore = new RedisTransientStore({
  environment: config.transient?.environment ?? "prod",
})
const loginService = new LoginService({ registry })
const credentialBroker = new CredentialBroker({ vault })
const coordinator = new CheckinCoordinator({
  registry,
  store,
  vault,
  config,
  loginService,
  credentialBroker,
  transientStore,
})
const pluginCompatibility = new PluginCompatibilityBridge({
  store,
  coordinator,
  credentialBroker,
  registry,
  vault,
  transientStore,
  adapter: new GenshinCompatibilityAdapter(),
})
coordinator.compatibilityBridge = pluginCompatibility
const codeSource = new CodeSourceRouter([
  new MiyousheLiveCodeSource({
    timeoutMs: config.codeSubscription.requestTimeoutMs,
  }),
  new KuroOfficialCodeSource({
    timeoutMs: config.codeSubscription.requestTimeoutMs,
  }),
  new SklandOfficialCodeSource({
    timeoutMs: config.codeSubscription.requestTimeoutMs,
  }),
  new TaygedoOfficialCodeSource({
    timeoutMs: config.codeSubscription.requestTimeoutMs,
  }),
])
const codeSubscriptions = new CodeSubscriptionService({
  store,
  source: codeSource,
  retentionDays: config.codeSubscription.deliveryRetentionDays,
})

export {
  codeSource,
  codeSubscriptions,
  config,
  coordinator,
  credentialBroker,
  loginService,
  pluginCompatibility,
  accountDatabase,
  accountDatabaseReady,
  registry,
  store,
  transientStore,
  vault,
}
