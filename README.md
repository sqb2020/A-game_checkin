<div align="center">

# A-game-checkin

面向 Yunzai v3 / Miao-Yunzai / TRSS-Yunzai 的多社区游戏签到插件

一次绑定社区账号自动发现角色，每天 `09:00` 统一签到并推送奖励卡片；支持国服前瞻兑换码订阅推送，凭证 AES-256-GCM 加密存储

</div>

## 安装

在 Yunzai 根目录执行：

```bash
git clone https://gitee.com/sqb_whu/A-game_checkin.git ./plugins/A-game_checkin
cd ./plugins/A-game_checkin
npm install --omit=dev
```

**配置加密主密钥**（必需，插件不会明文保存登录凭证，未配置时拒绝保存账号）：

```bash
node scripts/generate-key.js
```

把输出设置为 Yunzai 进程的环境变量并持久化（PM2 / systemd / 守护脚本对应的进程配置）：

```text
A_GAME_CHECKIN_MASTER_KEY=生成的密钥
```

配置完成后重启 Yunzai。请妥善备份主密钥——密钥丢失后已保存的凭证无法解密。

更新插件：发送 `#插件更新agame`，或进插件目录 `git pull` 后重启。

## 绑定账号

所有绑定操作在**机器人私聊**中完成，发送 `#绑定签到 <社区>` 按提示操作：

| 社区 | 游戏 | 登录方式 | 备用方式 |
| --- | --- | --- | --- |
| 米游社 | 原神、崩坏3、崩坏学园2、未定事件簿、崩坏：星穹铁道、绝区零 | App 扫码 | `#绑定签到 米游社 Cookie` |
| 森空岛 | 明日方舟、明日方舟：终末地 | 手机号 + 短信验证码 | `#绑定签到 森空岛 Token` |
| 库街区 | 战双帕弥什、鸣潮 | 手机号 + 极验 + 短信验证码 | `#绑定签到 库街区 Token` |
| 塔吉多 | 幻塔、异环 | 手机号 + 短信验证码 | `#绑定签到 塔吉多 Token` |

绑定后自动发现账号下的游戏角色，新角色默认开启每日自动签到。备用 Token 方式需要对应的登录 JSON / Cookie。

## 指令

| 指令 | 说明 |
| --- | --- |
| `#签到帮助 [绑定\|兑换码\|管理]` | 分主题图片帮助（顶部图片 + 双语标题 + 纯色暖米白背景 + 单层磨砂液态玻璃面板） |
| `#签到账号` / `#签到游戏` | 查看已绑定账号 / 游戏角色与编号 |
| `#签到日志 [今天\|昨天\|日期]` | 查看签到奖励卡片 |
| `#全部签到` | 立即执行当前用户全部签到 |
| `#签到原神` / `#签到鸣潮` … / `#签到 7` | 按游戏名签到全部同名角色，或按编号签到单个角色 |
| `#开启签到 3` / `#关闭签到 3` | 开启 / 暂停指定角色的自动签到 |
| `#删除签到账号 2` | 删除账号（60 秒内回复「确认删除」生效） |

国服前瞻兑换码（原神 / 星铁 / 绝区零 / 崩坏3 / 明日方舟 / 终末地 / 鸣潮 / 战双 / 异环，仅通知不自动兑换）：

| 指令 | 说明 |
| --- | --- |
| `#订阅前瞻兑换码 [游戏名]` | 订阅全部或指定游戏，新码主动私聊推送 |
| `#取消订阅前瞻兑换码 游戏名` / `#取消全部兑换码订阅` | 退订 |
| `#兑换码订阅` | 查看订阅状态卡片 |
| `#签到兑换码 [游戏名]` | 立即查询当前前瞻兑换码 |

与 genshin 插件共享米游社 Cookie 库（StarRail / ZZZ-Plugin 经 genshin 自动复用）：

```text
#登录共享状态  #导入插件登录  #授权 genshin 登录共享
#同步插件登录 [确认覆盖]  #开启/关闭登录同步  #撤销授权 genshin 登录共享
```

## 帮助图片

`#签到帮助` 主页面（支持 `#签到帮助 绑定` / `兑换码` / `管理` 分页）：

<img src="docs/preview/help-main.png" alt="#签到帮助 主页面" width="560">

其他分页：

<p>
<img src="docs/preview/help-binding.png" alt="#签到帮助 绑定" width="320">
<img src="docs/preview/help-codes.png" alt="#签到帮助 兑换码" width="320">
<img src="docs/preview/help-management.png" alt="#签到帮助 管理" width="320">
</p>

## 配置

默认配置在 `config/default.json`，自定义时新建 `config/config.json`（不提交 Git，深度合并），修改后重启：

```json
{
  "scheduler": { "defaultHour": 9 },
  "storage": { "attemptRetentionDays": 90 },
  "communities": { "kuro": { "enabled": true } }
}
```

登录凭证使用 AES-256-GCM 分包加密存于 SQLite（`data/accounts.sqlite`）；更新、迁移或重装前请同时备份 `data/accounts.sqlite`、`data/backups` 和主密钥——只备份数据库不备份密钥，无法恢复已绑定账号。

## 作者与声明

- **原作者**：[yoshino-xiao7/A-game_checkin](https://gitee.com/yoshino-xiao7/A-game_checkin)（[GitHub](https://github.com/yoshino-xiao7/A-game_checkin)）
- **本 fork**：[sqb_whu](https://gitee.com/sqb_whu) —— 修复 QQBot 官方接口下推送图片不显示的问题（私聊通知图片按适配器区分转换）
- 本项目仅供学习和个人账号管理使用，与米哈游、鹰角网络、库洛游戏及其社区产品无隶属关系；请遵守对应平台用户协议，自行承担使用第三方签到工具的账号风险
