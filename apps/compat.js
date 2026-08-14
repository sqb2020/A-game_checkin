import plugin from "../../../lib/plugins/plugin.js"
import { pluginCompatibility } from "../lib/runtime.js"

function context(e) {
  const adapter = e.adapter?.name || e.adapter_name || e.platform || "yunzai"
  return {
    identity: `${adapter}:${e.self_id}:${e.user_id}`,
    userId: String(e.user_id),
    botId: String(e.self_id ?? ""),
  }
}

function privateOnly(e) {
  if (!e.isGroup) return false
  e.reply("登录共享涉及账号凭证，请私聊机器人使用。")
  return true
}

function pluginState(name, state) {
  if (!state?.installed) return `${name}：未安装`
  return `${name}：已安装${state.version ? ` v${state.version}` : ""}`
}

export class GameCheckinCompatibilityApp extends plugin {
  constructor() {
    super({
      name: "A-game-checkin 登录共享",
      dsc: "统一账号与 genshin/StarRail/ZZZ 登录兼容桥",
      event: "message",
      priority: 500,
      rule: [
        { reg: "^#?(登录共享状态|账号授权)$", fnc: "status" },
        { reg: "^#?导入插件登录$", fnc: "importLogin" },
        { reg: "^#?授权\\s*genshin\\s*(?:登录共享|credential\\.compat\\.export)$", fnc: "grant" },
        { reg: "^#?撤销授权\\s*genshin(?:\\s*登录共享)?$", fnc: "revoke" },
        { reg: "^#?同步插件登录(?:\\s*确认覆盖)?$", fnc: "sync" },
        { reg: "^#?开启登录同步$", fnc: "enable" },
        { reg: "^#?关闭登录同步$", fnc: "disable" },
      ],
    })
  }

  async status(e) {
    if (privateOnly(e)) return
    const result = await pluginCompatibility.status(context(e).identity)
    const lines = [
      "登录共享状态",
      pluginState("genshin", result.plugins.genshin),
      pluginState("StarRail-plugin", result.plugins["StarRail-plugin"]),
      pluginState("ZZZ-Plugin", result.plugins["ZZZ-Plugin"]),
      "星铁与绝区零当前均复用 genshin 普通 Cookie。",
      "",
    ]
    if (!result.accounts.length) lines.push("尚未绑定米游社统一账号。")
    for (const [index, account] of result.accounts.entries()) {
      lines.push(
        `${index + 1}. ${account.displayName}`,
        `授权：${account.authorized ? "已授权" : "未授权"}｜自动同步：${account.autoSync ? "开启" : "关闭"}`,
        `状态：${account.syncStatus}${account.errorCode ? `（${account.errorCode}）` : ""}`,
        `最近同步：${account.lastSyncedAt ?? "从未"}`,
      )
    }
    return e.reply(lines.join("\n"))
  }

  async importLogin(e) {
    if (privateOnly(e)) return
    try {
      const results = await pluginCompatibility.importUser(context(e))
      const counts = results.reduce((map, item) => {
        map[item.kind] = (map[item.kind] ?? 0) + 1
        return map
      }, {})
      return e.reply(
        `插件登录导入完成：新增 ${counts.imported ?? 0}，更新 ${counts.updated ?? 0}，相同 ${counts.unchanged ?? 0}。\n` +
        "导入凭证已经过米游社在线验证；未输出或记录 Cookie。",
      )
    } catch (error) {
      return e.reply(`插件登录导入失败：${safeMessage(error)}`)
    }
  }

  async grant(e) {
    if (privateOnly(e)) return
    try {
      const result = await pluginCompatibility.grant(context(e).identity)
      return e.reply(
        `已授权 ${result.count} 个米游社账号向 genshin 兼容库同步普通 Cookie。\n` +
        "StarRail-plugin 与 ZZZ-Plugin 将通过 genshin 复用；本授权不包含 stoken、authkey 或高级权限。",
      )
    } catch (error) {
      return e.reply(safeMessage(error))
    }
  }

  async revoke(e) {
    if (privateOnly(e)) return
    const result = await pluginCompatibility.revoke(context(e).identity)
    return e.reply(
      `已撤销 ${result.count} 个登录共享授权并关闭自动同步。\n` +
      "genshin 中现有登录不会被擅自删除。",
    )
  }

  async sync(e) {
    if (privateOnly(e)) return
    const force = /确认覆盖\s*$/.test(String(e.msg ?? ""))
    const results = await pluginCompatibility.syncUser(context(e).identity, { force })
    if (!results.length) return e.reply("没有可同步的米游社账号。")
    const lines = results.map(item => {
      const prefix = item.accountName ? `${item.accountName}：` : ""
      if (item.kind === "synced") return `${prefix}✅ 已同步`
      if (item.kind === "unchanged") return `${prefix}☑️ 凭证一致，无需写入`
      if (item.kind === "denied") return `${prefix}⛔ 未授权，请先发送 #授权 genshin 登录共享`
      if (item.kind === "busy") return `${prefix}⏳ 同步任务正在执行`
      if (item.errorCode === "TARGET_CREDENTIAL_CONFLICT") {
        return `${prefix}⚠️ genshin 登录已独立变化，未覆盖；可选择 #导入插件登录，或发送 #同步插件登录 确认覆盖`
      }
      return `${prefix}❌ 同步失败（${item.errorCode ?? "SYNC_FAILED"}）`
    })
    return e.reply(["插件登录同步结果", ...lines].join("\n"))
  }

  async enable(e) {
    if (privateOnly(e)) return
    try {
      const result = await pluginCompatibility.setAutoSync(context(e).identity, true)
      return e.reply(`已为 ${result.count} 个米游社账号开启登录自动同步。`)
    } catch (error) {
      return e.reply(safeMessage(error))
    }
  }

  async disable(e) {
    if (privateOnly(e)) return
    const result = await pluginCompatibility.setAutoSync(context(e).identity, false)
    return e.reply(`已为 ${result.count} 个米游社账号关闭登录自动同步。`)
  }
}

function safeMessage(error) {
  const message = String(error?.message ?? "操作失败")
  if (/^[A-Z][A-Z0-9_]{2,64}$/.test(message)) return "操作失败，请检查登录状态后重试。"
  return message.replace(/(cookie|token|stoken)=[^;\s]+/gi, "$1=***")
}
