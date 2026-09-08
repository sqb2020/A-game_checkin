import plugin from "../../../lib/plugins/plugin.js"
import Runtime from "../../../lib/plugins/runtime.js"
import { codeSubscriptions, config, coordinator } from "../lib/runtime.js"
import {
  buildCodeCardData,
  buildRewardCardData,
  formatBatchResult,
  formatCodeNotification,
} from "../lib/notification/format.js"
import { notifyPrivateUser } from "../lib/notification/private.js"
import { createScheduledImageRenderer } from "../lib/notification/scheduled-render.js"

const renderScheduledImage = createScheduledImageRenderer({
  RuntimeClass: Runtime,
  renderImg: plugin.prototype.renderImg,
})

function dateInShanghai(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date)
}

const RELOGIN_COMMANDS = {
  miyoushe: "#绑定签到 米游社",
  skland: "#绑定签到 森空岛",
  kuro: "#绑定签到 库街区",
  taygedo: "#绑定签到 塔吉多",
}

function authExpiredReminder(results) {
  const expired = results.filter(result => result.kind === "auth-expired")
  if (!expired.length) return ""
  const groups = new Map()
  for (const result of expired) {
    const key = `${result.communityId}:${result.accountName}`
    const group = groups.get(key) ?? {
      communityId: result.communityId,
      accountName: result.accountName,
      targets: [],
    }
    group.targets.push(result.targetName)
    groups.set(key, group)
  }
  return [
    "⚠️ 检测到签到登录已失效，已暂停对应账号的后续自动签到。",
    ...[...groups.values()].flatMap(group => [
      `账号：${group.accountName}`,
      `受影响：${[...new Set(group.targets)].join("、")}`,
      `请私聊发送 ${RELOGIN_COMMANDS[group.communityId] ?? "#签到帮助"} 重新登录。`,
    ]),
  ].join("\n")
}

export class GameCheckinScheduler extends plugin {
  constructor() {
    super({
      name: "A-game-checkin 定时任务",
      dsc: "扫描到期的游戏签到订阅",
      event: "message",
      priority: 9999,
      rule: [],
    })
  }

  init() {
    this.task = [
      {
        name: "A-game-checkin 自动签到扫描",
        cron: config.scheduler.cron,
        fnc: this.scan.bind(this),
      },
    ]
    if (config.codeSubscription.enabled) {
      this.task.push({
        name: "A-game-checkin 国服前瞻兑换码扫描",
        cron: config.codeSubscription.cron,
        fnc: this.scanCodes.bind(this),
      })
    }
  }

  async scan() {
    const batches = await coordinator.runDue()
    for (const batch of batches) {
      try {
        const date = dateInShanghai()
        const logs = batch.results.map(result => ({
          ...result,
          resultKind: result.kind,
        }))
        let image
        try {
          image = await renderScheduledImage(
            "A-game_checkin",
            "reward/index",
            buildRewardCardData(logs, date, {
              kicker: "今日自动签到",
              title: "每日签到奖励",
              dateText: `${date} · 自动签到已完成`,
            }),
            { scale: 1.5, retType: "base64" },
          )
        } catch (error) {
          globalThis.logger?.warn?.(
            `[A-game-checkin] 自动签到卡片渲染失败，发送纯文字：${error.message}`,
          )
        }
        if (image) {
          try {
            await notifyPrivateUser(batch.user, image)
          } catch (error) {
            globalThis.logger?.warn?.(
              `[A-game-checkin] 自动签到卡片发送失败，发送纯文字：${error.message}`,
            )
            image = null
          }
        }
        if (!image) {
          await notifyPrivateUser(
            batch.user,
            formatBatchResult(batch.results, "自动游戏签到结果"),
          )
        }
        const reminder = authExpiredReminder(batch.results)
        if (reminder) await notifyPrivateUser(batch.user, reminder)
      } catch (error) {
        globalThis.logger?.error?.(`[A-game-checkin] 通知用户失败：${error.message}`)
      }
    }
  }

  async scanCodes() {
    if (this.codeScanRunning) return
    this.codeScanRunning = true
    try {
      const { batches, errors } = await codeSubscriptions.scan()
      for (const error of errors) {
        globalThis.logger?.warn?.(
          `[A-game-checkin] ${error.gameKey} 前瞻兑换码获取失败：${error.message}`,
        )
      }
      for (const batch of batches) {
        try {
          let image
          try {
            image = await renderScheduledImage(
              "A-game_checkin",
              "code/index",
              buildCodeCardData(batch),
              { scale: 1.5, retType: "base64" },
            )
          } catch (error) {
            globalThis.logger?.warn?.(
              `[A-game-checkin] 兑换码卡片渲染失败，发送纯文字：${error.message}`,
            )
          }
          if (image) {
            try {
              await notifyPrivateUser(batch.user, image)
            } catch (error) {
              globalThis.logger?.warn?.(
                `[A-game-checkin] 兑换码卡片发送失败，发送纯文字：${error.message}`,
              )
            }
          }
          await notifyPrivateUser(batch.user, formatCodeNotification(batch))
          await codeSubscriptions.markDelivered(
            batch.user.identity,
            batch.codes.map(code => code.id),
          )
        } catch (error) {
          globalThis.logger?.error?.(
            `[A-game-checkin] 兑换码通知用户失败：${error.message}`,
          )
        }
      }
    } finally {
      this.codeScanRunning = false
    }
  }
}
