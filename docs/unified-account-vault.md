# A-game_checkin 统一账号库升级方案

状态：已批准的后续升级基线

首次纳入版本：1.1.7

适用范围：A-game_checkin、TRSS-Yunzai，以及经过显式适配的第三方游戏插件

## 1. 结论

A-game_checkin 将从“签到插件内的账号存储”逐步升级为“多社区统一账号库与权限代理”。

采用以下固定技术路线：

- SQLite 保存必须长期存在的数据，使用插件独立数据库文件。
- Redis 只保存可丢失、可重建且带过期时间的临时状态。
- 社区凭证按权限包分别加密，数据库不保存明文凭证。
- A-game_checkin 是凭证的唯一权威来源，第三方插件通过兼容桥或权限代理使用凭证。
- 普通权限与高级权限分开登录、保存和授权，不默认索取 `stoken` 等高权限凭证。
- 每个提交都迭代版本；数据库结构通过不可变迁移脚本升级。

当前部署继续复用 Eridanus 已启动的 Redis：

```text
127.0.0.1:6379
TRSS-Yunzai database: 1
```

TRSS-Yunzai 只有在连接失败时才会尝试自行启动 Redis。A-game_checkin 不负责启动或停止 Redis。

## 2. 目标与非目标

### 2.1 目标

1. 用户对同一社区尽可能只登录一次。
2. 一个社区账号可以发现并管理多个游戏角色。
3. 原神、星铁、绝区零等插件可按授权复用米游社账号。
4. 后续可以接入新的社区、游戏和第三方插件，而不重写存储结构。
5. 登录更新、角色发现、插件同步和签到记录均支持事务、迁移、备份与回滚。
6. 任意第三方插件都不能因为获得一种权限而读取全部社区凭证。
7. Redis 清空或重启不会造成账号、授权、目标、签到历史或订阅丢失。

### 2.2 非目标

- 不在第一阶段替代 genshin、StarRail-plugin、ZZZ-Plugin 的游戏功能。
- 不允许第三方插件直接读取数据库或持有主加密密钥。
- 不默认获取最高权限凭证。
- 不在 QQ 消息、日志、错误堆栈或渲染数据中显示明文凭证。
- 不把 Redis、LevelDB 或 JSON 文件作为统一账号库的最终持久层。
- 单机部署阶段不引入 MySQL、PostgreSQL 或额外数据库服务。

## 3. 总体架构

```text
用户
  │
  ├─ 普通登录 ───────────────┐
  └─ 高级登录（显式授权） ────┤
                              ▼
                    Credential Broker
                    统一账号与权限代理
                      │       │
               持久数据       临时状态
                      │       │
                SQLite       Redis
                      │
       ┌──────────────┼──────────────┐
       ▼              ▼              ▼
   签到模块       兼容同步桥      能力代理
                       │              │
             genshin / 逍遥格式   后续原生接入插件
                       │
              StarRail / ZZZ 等
```

模块边界：

- `CredentialVault`：加密、解密、密钥版本和轮换。
- `AccountRepository`：用户、社区账号、角色和状态的事务访问。
- `CredentialBroker`：验证请求方身份、权限和用途，返回最小权限结果。
- `LoginService`：普通登录、高级登录、刷新、失效处理。
- `GrantService`：授权、撤销、有效期和审计。
- `PluginBridge`：与现有插件数据格式兼容；不得拥有主密钥。
- `CheckinCoordinator`：只申请 `checkin.execute` 能力，不直接理解其他高级凭证。
- `RedisSessionStore`：二维码会话、验证码会话、锁、限流和缓存。

## 4. 存储选型

### 4.1 SQLite

数据库文件：

```text
data/accounts.sqlite
```

不与 TRSS-Yunzai 的 `data/db/data.db` 共用文件。原因：

- 插件迁移、备份和回滚边界独立。
- 避免宿主或其他插件的表名、事务和生命周期冲突。
- 插件可以脱离当前宿主进行测试。
- 将来迁移 PostgreSQL 时边界清晰。

实现基线：

- ORM：Sequelize 6。
- SQLite 驱动：`@karinjs/sqlite3`。
- 开启外键约束。
- 开启 WAL 模式。
- 设置合理 `busy_timeout`。
- 写操作必须进入事务。
- 金额、次数、时间等字段使用明确类型，业务对象不以大段 JSON 代替关系结构。
- 社区特有的非敏感扩展允许进入版本化 JSON 字段。

建议初始化参数：

```sql
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA busy_timeout = 5000;
```

### 4.2 Redis

复用 TRSS-Yunzai 当前全局 Redis 客户端，不创建第二个 Redis 进程。A-game_checkin 所有键使用命名空间：

```text
agame:<environment>:<purpose>:<identity>
```

单机默认环境可以是 `prod`，例如：

```text
agame:prod:login:qr:<sessionId>
agame:prod:login:sms:<sessionId>
agame:prod:lock:sync:<accountId>
agame:prod:lock:checkin:<targetId>:<businessDate>
agame:prod:rate:miyoushe:<accountId>
agame:prod:cache:roles:<accountId>
```

Redis 中只允许保存：

- 二维码和短信登录的短期会话。
- 分布式操作锁和幂等键。
- 接口限流、退避状态和熔断状态。
- 可重新获取的角色、设备指纹或接口缓存。
- 调度器主节点租约（出现多实例部署后启用）。

要求：

- 除显式永久配置外，所有 A-game_checkin Redis 键必须设置 TTL。
- 登录 ticket、验证码不得进入日志。
- Redis 不保存唯一一份长期 Cookie、Token、授权或签到历史。
- Redis 不可用时，账号查询仍应工作；涉及锁和登录会话的操作应安全失败，不能绕过锁继续写入。

### 4.3 JSON 的去向

`data/accounts.json` 只作为迁移输入和短期回滚备份。SQLite 切换完成后不再双写，避免两个权威来源产生冲突。

## 5. 数据分类

| 分类 | 示例 | 存储 | 保护要求 |
| --- | --- | --- | --- |
| 身份数据 | QQ、Bot、平台身份 | SQLite | 最小展示、不可跨用户误合并 |
| 账号元数据 | 社区、脱敏名称、状态 | SQLite | 不包含明文凭证 |
| 普通凭证 | Cookie Token、Access Token | SQLite 密文 | 字段级加密、按用途授权 |
| 高级凭证 | stoken、mid、Refresh Token | SQLite 独立密文 | 显式登录、独立授权、强审计 |
| 设备凭证 | device ID、device FP | SQLite 密文或 Redis 缓存 | 与社区账号绑定 |
| 临时凭证 | 短信验证码、QR ticket | Redis/内存 | 短 TTL、用后即删、不落盘 |
| 角色与目标 | UID、区服、签到目标 | SQLite | 可查询、带唯一约束 |
| 授权 | 插件、能力、有效期 | SQLite | 可撤销、默认拒绝 |
| 签到历史 | 日期、结果、奖励 | SQLite | 不含认证请求体 |
| 安全审计 | 授权、同步、失效事件 | SQLite | 不含明文秘密 |

## 6. 数据模型

所有主键使用 UUID；所有时间以 UTC ISO 时间或数据库毫秒时间保存，显示时再转业务时区。

### 6.1 `schema_migrations`

| 字段 | 说明 |
| --- | --- |
| `version` | 单调递增迁移版本，唯一 |
| `name` | 迁移名称 |
| `checksum` | 迁移内容校验值 |
| `applied_at` | 应用时间 |

已应用迁移不得修改；修复必须新增迁移。

### 6.2 `users`

| 字段 | 说明 |
| --- | --- |
| `id` | 内部 UUID |
| `platform` | `qq` 等平台 |
| `platform_user_id` | 用户 ID |
| `bot_id` | 当前绑定 Bot，可为空 |
| `identity_key` | 兼容现有 identity 的稳定键，唯一 |
| `created_at` / `updated_at` | 时间 |

默认不自动合并不同平台身份。

### 6.3 `community_accounts`

| 字段 | 说明 |
| --- | --- |
| `id` | 账号 UUID |
| `user_id` | 所属用户 |
| `community_id` | `miyoushe`、`skland`、`kuro`、`taygedo` |
| `external_account_id` | 社区账号 ID |
| `display_name` | 脱敏展示名 |
| `status` | `valid`、`expired`、`risk_control`、`unknown` |
| `last_validated_at` | 最近在线验证时间 |
| `created_at` / `updated_at` | 时间 |

唯一约束：`user_id + community_id + external_account_id`。

### 6.4 `credential_bundles`

同一社区账号按权限包拆分保存：

| 字段 | 说明 |
| --- | --- |
| `id` | 凭证包 UUID |
| `account_id` | 社区账号 |
| `kind` | `basic`、`advanced`、`device`、`refresh` |
| `ciphertext` | AEAD 密文 |
| `key_id` | 使用的密钥版本 |
| `format_version` | 明文载荷结构版本 |
| `fingerprint` | 规范化凭证的 HMAC/SHA-256 指纹，不可反推明文 |
| `status` | `valid`、`expired`、`revoked`、`unknown` |
| `expires_at` | 已知过期时间，可为空 |
| `last_validated_at` | 最近验证时间 |
| `created_at` / `updated_at` | 时间 |

唯一约束：`account_id + kind`。更新凭证时先在线验证，再在事务内替换。

### 6.5 `game_roles`

| 字段 | 说明 |
| --- | --- |
| `id` | 角色 UUID |
| `account_id` | 社区账号 |
| `game_key` | 稳定游戏键 |
| `external_role_id` | UID 或社区角色 ID |
| `region` | 区服 |
| `nickname` | 昵称 |
| `level` | 可为空 |
| `metadata_json` | 版本化、非敏感社区扩展 |
| `last_discovered_at` | 最近发现时间 |
| `retired_at` | 角色不再出现时软删除 |

唯一约束：`account_id + game_key + region + external_role_id`。

### 6.6 `checkin_targets`

| 字段 | 说明 |
| --- | --- |
| `id` | 目标 UUID，迁移时保留旧 ID |
| `role_id` | 可为空，某些社区目标不对应角色 |
| `account_id` | 社区账号 |
| `external_id` | 社区目标 ID |
| `display_name` | 展示名 |
| `business_timezone` | 业务时区 |
| `enabled` | 是否自动签到 |
| `preferred_hour` | 计划小时 |
| `metadata_json` | 签到活动参数，不含凭证 |
| `created_at` / `updated_at` | 时间 |

### 6.7 `checkin_attempts` 与 `checkin_rewards`

尝试表保存结果、业务日期、触发方式、重试次数和错误分类；奖励拆成子表保存名称、数量、图标来源和资源 ID。

关键约束：同一目标同一业务日期可有多次尝试，但成功统计按 `target_id + business_date` 去重。月签到次数继续由成功业务日期集合计算，跨月自动归零。

### 6.8 `plugin_grants`

| 字段 | 说明 |
| --- | --- |
| `id` | 授权 UUID |
| `user_id` / `account_id` | 授权范围 |
| `plugin_id` | 规范化插件 ID |
| `capability` | 被授权能力 |
| `scope_json` | 游戏、角色等限制 |
| `status` | `active`、`revoked`、`expired` |
| `expires_at` | 可为空 |
| `granted_at` / `revoked_at` | 时间 |

默认拒绝；没有记录等于没有权限。

### 6.9 `plugin_sync_state`

保存兼容桥的目标插件、方向、最近同步指纹、时间和脱敏错误码。不保存导出的明文凭证。

### 6.10 `code_subscriptions`、`code_deliveries`

从 JSON 迁移现有兑换码订阅和去重记录，保留用户、游戏、启用状态、批次和送达时间。

### 6.11 `security_audit`

记录：登录成功/失败类别、权限新增/撤销、凭证轮换、同步目标、迁移、备份和恢复。只记录账号 UUID、插件 ID、能力、结果码和时间，不记录 Cookie、Token、手机号全值、请求头或响应体。

## 7. 凭证与加密设计

### 7.1 权限包

统一账号不等于统一明文对象。凭证至少拆为：

- `basic`：签到、角色发现和普通战绩需要的 Cookie/Token。
- `advanced`：`stoken_v2`、`mid` 等可生成 authkey 的高权限凭证。
- `device`：设备 ID、设备指纹及社区要求的设备参数。
- `refresh`：Refresh Token 等可换取新访问凭证的秘密。

调用方只能请求一个能力，Broker 决定需要哪个权限包。

### 7.2 加密封装

保留 AES-256-GCM，但升级密文元数据：

```json
{
  "version": 2,
  "keyId": "master-2026-01",
  "algorithm": "A256GCM",
  "iv": "base64url",
  "tag": "base64url",
  "ciphertext": "base64url"
}
```

AEAD Additional Authenticated Data 至少包含：

```text
account_id | community_id | credential_kind | format_version
```

这样密文即使被复制到另一账号或权限包也无法正常解密。

### 7.3 主密钥

- `A_GAME_CHECKIN_MASTER_KEY` 继续从进程环境提供，不写进数据库和 Git。
- 增加 `A_GAME_CHECKIN_KEY_ID` 标识密钥版本。
- 支持读取旧密钥集合完成轮换，但新写入只使用当前密钥。
- 轮换任务逐条解密、重新加密并事务提交；失败时保留旧密文。
- 日志只能记录 key ID，不能记录密钥或其哈希。

### 7.4 指纹

同步比较使用规范化凭证的 HMAC-SHA-256。建议使用与主密钥派生但用途分离的指纹密钥，避免普通 SHA-256 对低熵 Token 产生额外风险。

## 8. 能力模型

首批能力：

```text
account.profile.read
game.roles.read
game.record.read
checkin.execute
device.identity.use
authkey.issue
credential.compat.export
credential.refresh
```

规则：

- `checkin.execute` 不自动包含 `authkey.issue`。
- `authkey.issue` 必须显式授权，并要求高级凭证有效。
- `credential.compat.export` 风险高于代理调用，只对暂时无法原生接入的插件开放。
- 能通过 Broker 代请求完成的功能，不向插件返回明文凭证。
- 授权范围可以限制到社区、游戏或角色。

## 9. 米游社登录和插件兼容

### 9.1 普通登录

目标字段以实际接口返回为准，至少验证账号 ID 和普通 Cookie Token。流程：

1. 创建短期二维码会话。
2. 用户在官方客户端确认。
3. 解析返回 Cookie，禁止记录响应头。
4. 在线验证账号和角色。
5. 加密为 `basic` 权限包。
6. 发现原神、星铁、绝区零、崩坏3等角色。
7. 提示普通能力清单。

### 9.2 高级登录

高级登录单独触发并展示风险，目标是获得经过验证的 `stoken_v2 + mid` 等字段。不得因用户绑定签到而自动执行。

若官方流程或当前实现不能稳定、安全地取得完整字段，应停止并保留普通登录，不拼接、猜测或伪造高权限 Cookie。

### 9.3 当前兼容关系

- `genshin` 保存米游社 Cookie 和 QQ/UID 关系。
- `StarRail-plugin` 从 `genshin/model/user.js` 读取星铁 Cookie。
- `ZZZ-Plugin` 从同一模型读取绝区零 Cookie。
- 逍遥插件格式可保存 `stoken/mid`，供需要 authkey 的插件读取。

过渡期桥接：

```text
A-game_checkin -> genshin MysUser -> StarRail-plugin / ZZZ-Plugin
A-game_checkin -> 逍遥兼容格式 -> 高权限 authkey 功能
```

长期目标是第三方插件调用 Broker；兼容导出仅是过渡方案。

### 9.4 同步策略

- A-game_checkin 上线统一账号库后成为权威源。
- 初次迁移允许从 genshin 导入；必须由用户主动确认。
- 相同账号凭证冲突时，新凭证只有在线验证成功才能替换旧凭证。
- 同步使用指纹判断变化，不输出明文差异。
- 同步失败不覆盖目标插件仍可用的旧凭证。
- 自动同步必须可关闭。
- 撤销共享只停止后续同步；不得擅自删除用户在目标插件独立建立的账号。

## 10. 对外接口

### 10.1 进程内 Broker API

示意接口：

```js
await credentialBroker.request({
  requester: "StarRail-plugin",
  userIdentity: "qq:807581817",
  communityId: "miyoushe",
  capability: "game.record.read",
  scope: { gameKey: "star-rail", uid: "100000000" },
})
```

返回值优先是受限客户端或业务结果，而不是明文 Token：

```js
const result = await session.request("game-record", params)
```

确需兼容导出时，返回对象不得被序列化到日志，并应尽可能设置短有效期。

### 10.2 插件身份

插件 ID 不能仅由调用方字符串声明。过渡期使用内置适配器白名单；未来可增加本地插件清单、路径校验和版本范围。未知插件默认拒绝。

### 10.3 用户命令

规划命令：

```text
#统一账号
#统一登录 <社区>
#统一登录 米游社 高级权限
#登录共享状态
#账号授权
#授权 <插件> <能力>
#撤销授权 <插件> [能力]
#同步插件登录
#开启登录同步
#关闭登录同步
#登录安全状态
```

所有卡片只显示脱敏账号、能力、状态和时间。

## 11. 一致性、并发和幂等

- 每个账号同一时间只允许一个登录完成、刷新或同步事务。
- 单进程使用本地锁；接入 Redis 后使用带随机持有者值和 TTL 的锁。
- 释放 Redis 锁时必须校验持有者，不能直接删除别人的锁。
- 凭证更新采用乐观版本号，避免旧请求覆盖新登录。
- 签到继续按目标和业务日期幂等。
- 同步任务使用 `account + target plugin + fingerprint` 作为幂等依据。
- 数据库唯一约束是最终防线，不能只依赖应用层先查后写。

## 12. 错误与降级

| 故障 | 行为 |
| --- | --- |
| SQLite 不可用 | 停止所有写入和需要凭证的任务，禁止退回 JSON 明文或 Redis |
| Redis 不可用 | 账号只读可用；登录、同步和需要分布式锁的操作安全失败 |
| 主密钥缺失 | 拒绝解密和保存凭证，公开帮助等无凭证功能可继续 |
| 普通凭证失效 | 标记 basic 失效，不自动撤销仍独立有效的 advanced 包 |
| 高级凭证失效 | 禁用 authkey 能力，普通签到继续使用 basic 包 |
| 目标插件缺失 | 标记未安装，不创建虚假同步成功记录 |
| 同步失败 | 保留两边旧数据，记录脱敏错误并允许重试 |
| 数据迁移失败 | 事务回滚，继续使用旧版本程序和 JSON，不半切换 |

## 13. 日志与审计

必须在日志入口统一脱敏以下键名及其大小写、v2变体：

```text
cookie
authorization
token
stoken
ltoken
cookie_token
login_ticket
refresh_token
device_fp
device_id
mid
```

错误对象、HTTP请求配置、响应头和 Redis 会话不得直接传给 logger。测试必须包含日志泄露断言。

安全审计保留事件，不保留秘密。例如：

```json
{
  "event": "grant.created",
  "accountId": "uuid",
  "pluginId": "ZZZ-Plugin",
  "capability": "authkey.issue",
  "result": "success"
}
```

## 14. 备份与恢复

### 14.1 备份

- 每日使用 SQLite在线备份 API 或 `VACUUM INTO` 生成一致快照。
- 默认保留 14 份，可配置。
- 备份文件只包含密文，但仍按敏感文件处理。
- 主密钥不得和数据库备份存放在同一目录或同一压缩包。
- 备份完成后记录文件大小、数据库 schema 版本和校验值。

建议目录：

```text
data/backups/accounts-YYYY-MM-DD.sqlite
```

### 14.2 恢复

1. 停止调度和写入。
2. 校验备份文件和 schema 版本。
3. 验证当前环境拥有所需 key ID。
4. 恢复到临时文件并运行完整性检查。
5. 原子替换当前数据库。
6. 启动后执行只读验证，再恢复调度。

## 15. JSON 到 SQLite 的迁移

迁移必须可重复执行且失败可回滚：

1. 检测 `accounts.json` 和 SQLite 状态。
2. 为 JSON 创建只读时间戳备份。
3. 创建临时 SQLite 数据库并应用全部迁移。
4. 导入用户和社区账号，保留账号、目标 ID。
5. 原样迁移现有加密凭证，标记为 v1；不在日志解密。
6. 导入目标、签到尝试、奖励、兑换码订阅和送达记录。
7. 比较用户、账号、目标、尝试和订阅数量。
8. 运行外键检查和完整性检查。
9. 原子启用 SQLite。
10. 写入迁移完成标记。

切换后不再写 JSON。回滚只能在 SQLite 尚未产生新业务写入时直接恢复；已有新写入时必须通过反向迁移工具导出，不能直接覆盖。

## 16. 测试策略

### 16.1 单元测试

- 每张表的唯一约束和级联策略。
- 凭证包加解密、错误 AAD、错误 key ID和密钥轮换。
- 能力授权、范围限制、过期和撤销。
- 日志脱敏。
- Redis键 TTL和安全释放锁。
- 月签到次数跨月归零。

### 16.2 集成测试

- JSON 到 SQLite 完整迁移。
- 普通登录验证失败不覆盖旧凭证。
- 高级凭证失效不影响普通签到。
- 从 genshin 导入与向 genshin 同步。
- StarRail-plugin、ZZZ-Plugin通过 genshin 兼容层读取账号。
- 逍遥格式导出仅在明确授权后发生。
- Redis 停止、重启和清空后的降级行为。
- SQLite事务中途异常完整回滚。

### 16.3 安全测试

- 搜索日志、数据库非密文字段、错误消息和渲染输出，确保无 Token。
- 未授权插件申请任意能力必须失败。
- 密文跨账号复制后必须因 AAD 不匹配而失败。
- 旧指纹同步不得覆盖新凭证。
- 非主人不能执行全局账号、备份、恢复或授权管理操作。

### 16.4 验收门槛

- 所有现有测试继续通过。
- 新增迁移、授权、同步、降级和泄露测试通过。
- 真实旧 JSON 副本演练迁移成功。
- 数据库完整性检查通过。
- 重启后账号、目标、历史和授权保持一致。
- Redis 清空后长期数据不变。

## 17. 分阶段版本路线

每个阶段独立提交、独立版本、可回滚；不得把多个高风险迁移混入同一提交。

### 1.1.7：方案基线

- 纳入本文档。
- README 增加架构入口。
- 不改变运行数据。

### 1.1.8：兼容性验证基线

- 核对当前安装的 genshin、StarRail-plugin、ZZZ-Plugin、miao-plugin 与逍遥源码。
- 实测米游社 Web 与 App 二维码登录的当前响应结构。
- 记录 TRSS-Yunzai 的 SQLite、Sequelize 与 Redis 运行配置。
- 修复米游社“二维码已失效”状态归类。
- 不保存本次诊断产生的任何凭证。

### 1.1.9：SQLite 基础设施

- 引入 Sequelize 与 SQLite驱动。
- 建立迁移器、连接健康检查和独立数据库。
- 建立 Repository 接口和 SQLite测试数据库。
- 业务仍读取 JSON，不切换生产数据。

实现状态：已完成。启动时只初始化 `schema_migrations` 与 `app_metadata`，校验迁移 checksum、外键和数据库完整性；任何账号、凭证、目标、签到或兑换码业务数据仍只由 JSON Repository 读写。

依赖审计：Sequelize 6.37.8 当前间接依赖的 `uuid` 被 npm 标记为 `GHSA-w5hq-g745-h8pq`，上游暂无可用自动修复。本阶段不调用受影响的 UUID v3/v5/v6 外部 Buffer API，迁移 checksum 使用 Node `crypto`；在 1.2.0 建立生产业务表前必须重新审计依赖，内部主键继续优先使用 `crypto.randomUUID()`，不得调用该受影响路径。

### 1.2.0：数据迁移与切换

- 建立完整核心表。
- 实现 JSON 备份、导入、核对、原子切换和回滚保护。
- SQLite 成为唯一持久层。
- 删除业务层对 JSON 结构的直接依赖，但保留只读迁移器。

实现状态：已完成。新增用户、社区账号、基础凭证包、签到目标、签到尝试、奖励、兑换码订阅、兑换码和投递表；业务通过统一 Repository 契约读写。首次切换执行以下保护：

1. 将原 JSON 以 `0600` 权限复制到 `data/backups/json` 并计算 SHA-256。
2. 在单个 SQLite 事务内导入全部记录，凭证密文只进入 `credential_bundles`，不复制到账号扩展 JSON。
3. 对用户、账号、目标、尝试、奖励、订阅、兑换码和投递数量逐项核对。
4. 对规范化业务快照计算语义摘要并比较，随后运行外键和完整性检查。
5. 数据库提交成功后写入 `data/.sqlite-active`；此后停止读取和写入 JSON。
6. 迁移提交前失败时回退原 JSON；数据库已经激活后即使文件标记写入失败，也继续使用 SQLite，禁止产生双写分叉。
7. 已切换环境的 SQLite 不可用时安全失败，不允许用旧 JSON 启动业务写入。

2026-08-13 已使用当前部署数据做不落盘演练：1 个用户、4 个账号、9 个目标、117 次签到、106 条奖励、9 个兑换码订阅、9 条兑换码记录和 12 条投递记录全部通过数量与语义摘要核对；临时数据库健康检查为 `integrity=ok` 且无外键错误。

依赖复核：Sequelize 间接依赖的旧 `uuid` 公告仍无上游可用修复。本版本的 UUID 继续由 Node `crypto.randomUUID()` 生成，未调用公告涉及的 v3/v5/v6 Buffer API；该风险不会被忽略，后续依赖升级仍需复核。

### 1.2.1：统一账号与权限包

- 凭证拆分为 basic/device/refresh/advanced。
- 引入密文 v2、AAD、key ID和指纹。
- 普通登录迁入 LoginService。
- 现有签到功能使用 Broker内部能力。

实现状态：已完成。

- `LoginService` 统一负责社区凭证规范化、在线验证和角色发现，验证成功后才进入账号事务。
- 凭证按社区实际字段拆为 `basic`、`device`、`refresh`；`advanced` 能力和表结构已经建立，但普通登录明确不会创建它。
- 密文 v2 使用 AES-256-GCM，并将 `account_id | community_id | kind | format_version` 作为 AAD；跨账号、跨社区或跨权限包复制密文会认证失败。
- 每个权限包保存 `key_id`、格式版本、状态、修订号、最近验证时间和 HMAC-SHA-256 指纹。指纹密钥由主密钥通过 HKDF 做用途分离，不使用可离线猜测的普通 SHA-256。
- 支持 `A_GAME_CHECKIN_KEY_ID` 和只读旧密钥映射 `A_GAME_CHECKIN_OLD_KEYS`；新密文只使用当前 key ID。
- 内部 Broker 以能力解析所需权限包。`checkin.execute` 只向 A-game_checkin 自身开放；所有外部调用当前默认拒绝，等待后续授权阶段。
- 旧 v1 聚合密文继续可读，并在下一次需要凭证时、调用社区接口之前原子拆包升级到 v2。升级不产生 `advanced` 权限。
- 账号认证失效时只标记 `basic` 包失效，不撤销独立的高级包；刷新凭证时按实际字段更新对应包。

2026-08-13 使用正式数据库一致性快照完成演练：4 个旧账号全部解密并转换为 8 个 v2 权限包，schema v3、完整性和外键检查通过，正式数据库未被修改。

### 1.2.2：Redis 会话、锁与限流

- 复用 TRSS 全局 Redis。
- 加入命名空间、TTL、会话和安全锁。
- Redis不可用时执行规定的降级策略。
- 不由插件启动 Redis。

完成状态（2026-08-14）：已实现 `agame:<environment>` 命名空间、二维码/短信/手工凭证登录会话、登录限流，以及按目标和业务日期加锁的签到锁。锁使用随机持有者值和 TTL，并通过 Lua 比较持有者后释放。生产运行只读取 TRSS 的 `global.redis`，不创建客户端、不连接 Redis，也不启动 Redis 进程；Redis 不可用时登录和签到安全停止，SQLite 账号只读查询保持可用。

### 1.2.3：现有插件普通凭证兼容桥

- 检测 genshin、StarRail-plugin、ZZZ-Plugin。
- 支持主动从 genshin 导入。
- 支持经用户授权同步普通 Cookie 到 genshin。
- 增加共享状态、指纹、冲突保护和撤销同步。

完成状态（2026-08-14）：已确认当前 StarRail-plugin `1.0.0` 和 ZZZ-Plugin `2.5.0` 均直接读取 genshin 的 `MysUser/NoteUser`，因此只建立一条 genshin 兼容桥。支持用户主动导入、在线验证后更新、显式 `credential.compat.export` 授权、手动/自动同步、Redis 同步锁、HMAC 指纹幂等和目标独立变更冲突保护。撤销授权只停止后续同步，不删除目标插件现有登录；普通桥不读取或导出高级凭证。

### 1.2.4：森空岛匿名设备指纹兼容

- 前瞻兑换码查询通过森空岛网页官方 SDK 获取 B 型设备指纹。
- 设备指纹在进程内缓存，并在服务端判定无效时自动重建一次。
- 匿名 Token 刷新与搜索签名使用同一个设备指纹。

### 1.2.5：定时卡片发送可靠性

- 自动签到和兑换码卡片通过 TRSS 临时 HTTP 文件服务发送，避免大型 Base64 消息造成 PMHQ WebSocket 超时。
- 渲染异常与发送异常分别记录，图片发送失败时仍保留纯文字兜底。

### 1.2.6：月初签到与兑换码稳定性

- 塔吉多签到补齐 WebView DS 请求头，并在 HTTP 402 时兼容回退已验证的旧签名版本。
- 米游社 `-500004` 与库街区月度活动尚未开放改为可重试状态。
- 前瞻兑换码来源改为顺序轮询，瞬时网络故障自动重试并记录底层错误码。
- 默认扫描间隔由 2 分钟调整为 10 分钟，降低官方社区匿名接口的并发与限流压力。

### 1.3.0：高级凭证与 authkey

- 增加单独的米游社高级登录。
- 加密保存 advanced 权限包。
- 增加 `authkey.issue` 授权。
- 支持逍遥格式兼容，但不要求安装逍遥插件。
- 普通签到不依赖高级权限。

### 1.3.1：原生 Broker 与审计

- 发布稳定进程内 Broker API。
- 增加插件身份白名单和细粒度 scope。
- 尽量使用代请求代替明文凭证导出。
- 完成安全审计和授权卡片。

### 1.3.2：备份、恢复和密钥轮换

- 自动一致性备份和保留策略。
- 恢复检查与主人命令。
- 多 key ID读取和在线密钥轮换。
- 完成灾难恢复演练文档。

## 18. 阶段完成定义

一个版本只有同时满足以下条件才算完成：

1. 数据迁移或结构变化有对应迁移脚本。
2. 新旧行为有自动化测试。
3. 凭证不会出现在日志和响应中。
4. README、帮助命令和版本号同步更新。
5. 本地检查和全部测试通过。
6. Git工作区只包含本次范围的修改。
7. 提交已推送 GitHub 和 Gitee。
8. 涉及生产数据切换时，已先生成可验证备份。

## 19. 已锁定决策

后续实现默认遵循以下决策，除非新的事实证明必须修订本文档：

- 单机阶段使用独立 SQLite，不上外部数据库服务。
- Redis 复用当前实例，只做临时状态。
- A-game_checkin 最终是账号权威源。
- 普通权限与高级权限分离。
- 优先代理能力，兼容导出是过渡手段。
- 第三方插件无权取得主密钥或直接读取凭证表。
- JSON 迁移后停止双写。
- 每次提交迭代版本并同时推送 GitHub、Gitee。

## 20. 2026-08-13 兼容性验证基线

### 20.1 已检查版本

| 组件 | 本地版本或提交 | 验证结论 |
| --- | --- | --- |
| genshin | `a48a5711ca96` | 普通米游社账号的实际存储和读取方 |
| StarRail-plugin | `1.0.0` / `e1ecd662b2b1` | 普通账号读取 genshin，高级 authkey 读取逍遥 |
| ZZZ-Plugin | `2.5.0` / `d1f5b65b03fc` | 普通账号读取 genshin，高级 authkey 读取逍遥 |
| miao-plugin | `2.3.3` / `5fc00af4fb9e` | 不独立保存完整米游社登录态 |
| xiaoyao-cvs-plugin | `e7ab3e8b276a`（只读源码核对，未安装） | 保存高级凭证并提供扫码命令，但当前响应假设需要更新 |

### 20.2 普通 Cookie 的真实格式

genshin 使用 TRSS 的 Sequelize 配置和 `data/db/data.db`，账号模型为 `MysUsers`：

- 主键 `ltuid`。
- `ck` 保存 Cookie 字符串。
- `device` 保存设备 ID。
- `uids` 保存序列化角色映射。

StarRail-plugin 和 ZZZ-Plugin 均通过 genshin 的 `getMysUser(game)` 读取普通 Cookie、米游社账号 ID和设备 ID，不需要各自再登录一次。genshin 当前接受的 V2 关键字段为：

- `cookie_token_v2`。
- `account_mid_v2` 或 `ltmid_v2`。
- 通常同时带有 `ltoken_v2` 与 `ltuid_v2`。

2026-08-13 使用米游社官方 Web 二维码完成一次不落盘实测。响应的 Cookie 字段名为：

`account_id`、`account_id_v2`、`account_mid_v2`、`cookie_token_v2`、`ltmid_v2`、`ltoken_v2`、`ltuid`、`ltuid_v2`、`uni_web_token`，以及非账号业务 Cookie `aliyungf_tc`。

结论：当前官方 Web 二维码足以生成 genshin 可接受的 V2 普通 Cookie；同步时必须过滤无关 Cookie，并复用同一个设备 ID。

### 20.3 高级凭证的真实消费路径

StarRail-plugin 的 authkey 路径动态导入逍遥 `model/user.js`，需要 `stuid + stoken + mid`。ZZZ-Plugin 同样读取逍遥按 QQ 保存的 YAML，并按米游社账号 ID匹配 `stuid`。

逍遥当前源码把高级凭证保存到 `plugins/xiaoyao-cvs-plugin/data/yaml/<QQ>.yaml`，同一米游社账号可能按多个游戏 UID重复出现。兼容导出必须按照它的实际键结构生成，不能只写一条账号级记录。

2026-08-13 使用米游社官方 App 二维码完成不落盘实测：

- `data.user_info` 确认包含 `aid` 与 `mid`。
- `data.tokens` 是数组，但当前元素结构为 `{ token_type, token }`，没有旧代码优先查找的 `name` 字段。
- 逍遥当前实现的按 `name` 查找分支已经不匹配当前响应；其 `tokens[0]` 回退仍可能取得 token，但依赖数组顺序，不应成为新实现的协议保证。
- 因诊断只记录字段名且随即销毁响应，本次没有保留或导出任何 token 值。

结论：普通 Cookie 和高级响应容器均已验证。1.3.0 实施时必须根据 `token_type` 建立显式映射，并通过官方 token 换取接口做能力验证；不得直接复制按 `name` 查找或盲取 `tokens[0]` 的逻辑。

### 20.4 安全发现

- 逍遥扫码路径会把完整扫码响应写入 Bot 日志，可能包含高级 token 和用户信息；统一账号库不得调用这段实现。
- A-game_checkin 必须独立实现只写入加密 Vault 的登录流程，日志仅允许状态、字段名和不可逆指纹。
- xiaoyao-cvs-plugin 使用 GPL 许可证；A-game_checkin 为 MIT 项目，不复制其实现代码，只根据外部数据格式建立互操作层。
- 兼容导出必须显式授权、原子写入并限制文件权限；默认优先使用 Broker 代请求。

### 20.5 TRSS 运行环境

- Sequelize 方言为 SQLite，数据库为 `data/db/data.db`。
- Redis 为 `127.0.0.1:6379`、数据库 `1`，当前配置复用既有服务。
- A-game_checkin 仍应使用独立 `data/accounts.sqlite`，只复用 Redis 客户端，不启动新的 Redis 进程。

### 20.6 后续仍需动态复核

- 1.3.0 实施高级凭证时，重新确认 `token_type` 语义、token 换取接口和刷新接口。
- 每次升级 genshin、StarRail-plugin、ZZZ-Plugin 或逍遥兼容格式时运行契约测试。
- TRSS-Yunzai 升级后重新确认 Sequelize 模型加载和全局 Redis API。
- 新社区接入时确认 Token 刷新规则、设备绑定要求和撤销语义。

以上均属于可能随官方接口或第三方插件升级而变化的事实，不能永久依赖本次快照。
