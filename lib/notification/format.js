import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { localArknightsRewardIcon } from "../communities/skland/arknights-items.js"

const HELP_RESOURCE_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "resources",
  "help",
)
let cachedHelpVersion = ""
let cachedHelpLensMap = null

function getHelpVersion() {
  if (cachedHelpVersion) return cachedHelpVersion
  try {
    const pkgFile = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      "..",
      "..",
      "package.json",
    )
    cachedHelpVersion = JSON.parse(fs.readFileSync(pkgFile, "utf8")).version || "1.2.8"
  } catch {
    cachedHelpVersion = "1.2.8"
  }
  return cachedHelpVersion
}

function getHelpLensMap() {
  if (cachedHelpLensMap !== null) return cachedHelpLensMap
  try {
    const file = path.join(HELP_RESOURCE_DIR, "lens-map.jpg")
    cachedHelpLensMap = "data:image/jpeg;base64," + fs.readFileSync(file).toString("base64")
  } catch {
    cachedHelpLensMap = ""
  }
  return cachedHelpLensMap
}

const LABELS = {
  success: "✅",
  "already-done": "☑️",
  "auth-expired": "🔑",
  "risk-control": "⚠️",
  retryable: "⏳",
  "permanent-failure": "❌",
  skipped: "⏭️",
}

function monthlyCheckinText(item) {
  if (!/^\d{4}-\d{2}$/.test(String(item?.checkinMonth ?? ""))) return ""
  const count = Number(item?.monthlyCheckinCount)
  if (!Number.isFinite(count)) return ""
  return `${Number(item.checkinMonth.slice(5, 7))}月签到 ${count} 次`
}

const COMMUNITY_CARD_META = {
  miyoushe: {
    name: "米游社",
    theme: "miyoushe",
    icon: "reward/icons/community/miyoushe.jpg",
  },
  skland: {
    name: "森空岛",
    theme: "skland",
    icon: "reward/icons/community/skland.jpg",
  },
  kuro: {
    name: "库街区",
    theme: "kuro",
    icon: "reward/icons/community/kuro.jpg",
  },
  taygedo: {
    name: "塔吉多",
    theme: "taygedo",
    icon: "reward/icons/community/taygedo.jpg",
  },
}

const GAME_CARD_ICONS = {
  原神: "reward/icons/game/genshin.jpg",
  "崩坏：星穹铁道": "reward/icons/game/star-rail.jpg",
  绝区零: "reward/icons/game/zenless.jpg",
  崩坏3: "reward/icons/game/honkai3.jpg",
  明日方舟: "reward/icons/game/arknights.jpg",
  "明日方舟：终末地": "reward/icons/game/endfield.jpg",
  鸣潮: "reward/icons/game/wuthering-waves.jpg",
  战双帕弥什: "reward/icons/game/punishing-gray-raven.jpg",
  幻塔: "reward/icons/game/tower-of-fantasy.jpg",
  异环: "reward/icons/game/neverness-to-everness.jpg",
}

const HELP_BACKGROUNDS = [
  {
    image: "help/backgrounds/hoyoverse.webp",
    label: "米游社 · 原神 / 星铁 / 绝区零",
    position: "center 30%",
    accent: "hoyoverse",
  },
  {
    image: "help/backgrounds/arknights.jpg",
    label: "森空岛 · 明日方舟",
    position: "center 28%",
    accent: "arknights",
    theme: "arknights",
  },
  {
    image: "help/backgrounds/endfield.jpg",
    label: "森空岛 · 明日方舟：终末地",
    position: "center 30%",
    accent: "endfield",
  },
  {
    image: "help/backgrounds/wuthering-waves.webp",
    label: "库街区 · 鸣潮",
    position: "center 26%",
    accent: "wuthering",
  },
  {
    image: "help/backgrounds/punishing-gray-raven.jpg",
    label: "库街区 · 战双帕弥什",
    position: "center 30%",
    accent: "pgr",
  },
  {
    image: "help/backgrounds/neverness-to-everness.webp",
    label: "塔吉多 · 异环 / 幻塔",
    position: "center 30%",
    accent: "taygedo",
  },
  {
    image: "help/backgrounds/arknights-first-of-a-thousand-autumns.webp",
    label: "森空岛 · 明日方舟",
    position: "center 38%",
    accent: "arknights",
    theme: "arknights",
  },
  {
    image: "help/backgrounds/arknights-unrealized-realities.webp",
    label: "森空岛 · 明日方舟",
    position: "center 34%",
    accent: "arknights",
    theme: "arknights",
  },
  {
    image: "help/backgrounds/arknights-childrens-day-2026.webp",
    label: "森空岛 · 明日方舟",
    position: "center 38%",
    accent: "arknights",
    theme: "arknights",
  },
  {
    image: "help/backgrounds/arknights-65-anniversary.webp",
    label: "森空岛 · 明日方舟",
    position: "center 38%",
    accent: "arknights",
    theme: "arknights",
  },
  {
    image: "help/backgrounds/arknights-450k-commemorative.webp",
    label: "森空岛 · 明日方舟",
    position: "center 36%",
    accent: "arknights",
    theme: "arknights",
  },
  {
    image: "help/backgrounds/honkai-impact-3rd-silverwings.webp",
    label: "米游社 · 崩坏3",
    position: "center 40%",
    accent: "hoyoverse",
    theme: "honkai3",
  },
]

function selectCardBackground(backgroundIndex) {
  if (Number.isInteger(backgroundIndex)) {
    return HELP_BACKGROUNDS[Math.abs(backgroundIndex) % HELP_BACKGROUNDS.length]
  }

  const themes = new Map()
  for (const background of HELP_BACKGROUNDS) {
    const theme = background.theme ?? background.image
    const entries = themes.get(theme) ?? []
    entries.push(background)
    themes.set(theme, entries)
  }
  const themeEntries = [...themes.values()]
  const selectedTheme = themeEntries[Math.floor(Math.random() * themeEntries.length)]
  return selectedTheme[Math.floor(Math.random() * selectedTheme.length)]
}

export function buildAccountCardData(accounts, backgroundIndex) {
  const statusMeta = {
    valid: { text: "已连接", className: "valid" },
    expired: { text: "登录失效", className: "expired" },
    "risk-control": { text: "需要验证", className: "warning" },
  }

  return {
    imgType: "png",
    background: selectCardBackground(backgroundIndex),
    accountCount: accounts.length,
    targetCount: accounts.reduce(
      (sum, account) => sum + Number(account.targetCount ?? 0),
      0,
    ),
    accounts: accounts.map((account, index) => {
      const community = COMMUNITY_CARD_META[account.communityId] ?? {
        name: "游戏社区",
        theme: "default",
      }
      const status = statusMeta[account.credentialStatus] ?? {
        text: "状态未知",
        className: "unknown",
      }
      return {
        index: String(index + 1).padStart(2, "0"),
        displayName: account.displayName,
        targetCount: Number(account.targetCount ?? 0),
        roles: (account.roles ?? []).map(role => ({
          gameName: role.gameName,
          playerName: role.playerName,
          enabled: role.enabled,
          stateText: role.enabled ? "自动签到" : "已暂停",
          stateClass: role.enabled ? "enabled" : "disabled",
          preferredTime: `${String(role.preferredHour ?? 9).padStart(2, "0")}:00`,
          monthlyText: monthlyCheckinText(role),
          icon: GAME_CARD_ICONS[role.gameName],
        })),
        ...community,
        ...status,
      }
    }),
    copyright: "Created By A-game_checkin",
  }
}

export function buildGameCardData(targets, backgroundIndex) {
  const games = targets.map((target, index) => {
    const [gameName, ...playerParts] = String(
      target.displayName ?? "游戏角色",
    ).split(" · ")
    const community = COMMUNITY_CARD_META[target.communityId] ?? {
      name: "游戏社区",
      theme: "default",
    }
    return {
      number: String(index + 1).padStart(2, "0"),
      gameName,
      playerName: playerParts.join(" · ") || "已绑定角色",
      gameIcon: GAME_CARD_ICONS[gameName],
      communityName: community.name,
      communityIcon: community.icon,
      theme: community.theme,
      enabled: Boolean(target.enabled),
      stateText: target.enabled ? "自动签到" : "已暂停",
      stateClass: target.enabled ? "enabled" : "disabled",
      preferredTime: `${String(target.preferredHour ?? 9).padStart(2, "0")}:00`,
      monthlyText: monthlyCheckinText(target),
    }
  })

  return {
    imgType: "png",
    background: selectCardBackground(backgroundIndex),
    gameCount: games.length,
    enabledCount: games.filter(game => game.enabled).length,
    games,
    copyright: "Created By A-game_checkin",
  }
}

const helpSvg = inner => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + inner + '</svg>'
const HELP_ICONS = {
  card: helpSvg('<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18"/><path d="M7 15h4"/>'),
  gamepad: helpSvg('<rect x="3" y="8" width="18" height="10" rx="4"/><path d="M8 11v4"/><path d="M6 13h4"/><circle cx="15.5" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="18" cy="14" r="1" fill="currentColor" stroke="none"/>'),
  gift: helpSvg('<rect x="4" y="9" width="16" height="11" rx="2"/><path d="M12 9v11"/><path d="M4 13h16"/><path d="M12 9c-3 0-4-2-3-3s3 0 3 3c0-3 2-4 3-3s0 3-3 3z"/>'),
  calendar: helpSvg('<rect x="3.5" y="5" width="17" height="16" rx="3"/><path d="M8 3v4"/><path d="M16 3v4"/><path d="M3.5 10h17"/>'),
  select: helpSvg('<rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8 12 3 3 5-6"/>'),
  shield: helpSvg('<path d="M12 3l7 3v5c0 4.5-2.8 8-7 10-4.2-2-7-5.5-7-10V6z"/><path d="m9 12 2 2 4-4"/>'),
  hash: helpSvg('<path d="M9 3 7 21"/><path d="M17 3l-2 18"/><path d="M4 9h17"/><path d="M3 15h17"/>'),
  toggleOn: helpSvg('<rect x="3" y="7" width="18" height="10" rx="5"/><circle cx="16" cy="12" r="2.5"/>'),
  toggleOff: helpSvg('<rect x="3" y="7" width="18" height="10" rx="5"/><circle cx="8" cy="12" r="2.5"/>'),
  bell: helpSvg('<path d="M6 17h12l-1.5-2.5V10a4.5 4.5 0 0 0-9 0v4.5z"/><path d="M10 20a2 2 0 0 0 4 0"/>'),
  target: helpSvg('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/><circle cx="12" cy="12" r=".8" fill="currentColor" stroke="none"/>'),
  bellOff: helpSvg('<path d="M4 4l16 16"/><path d="M7 17h11l-1.5-2.5V10a4.5 4.5 0 0 0-7.8-3.1"/><path d="M10 20a2 2 0 0 0 4 0"/>'),
  list: helpSvg('<path d="M8 6h12"/><path d="M8 12h12"/><path d="M8 18h12"/><circle cx="4" cy="6" r="1" fill="currentColor" stroke="none"/><circle cx="4" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="4" cy="18" r="1" fill="currentColor" stroke="none"/>'),
  search: helpSvg('<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/>'),
  xCircle: helpSvg('<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6"/><path d="m15 9-6 6"/>'),
  refresh: helpSvg('<path d="M20 11a8 8 0 0 0-14.9-3"/><path d="M4 5v4h4"/><path d="M4 13a8 8 0 0 0 14.9 3"/><path d="M20 19v-4h-4"/>'),
  trash: helpSvg('<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v5"/><path d="M14 11v5"/>'),
  activity: helpSvg('<path d="M3 12h4l2.5-7 4 14 2.5-7h5"/>'),
  download: helpSvg('<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 19h16"/>'),
  key: helpSvg('<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9"/><path d="m16 7 3 3"/><path d="m19 4 2 2"/>'),
  undo: helpSvg('<path d="M9 7H4V2"/><path d="M4 7a8 8 0 1 1 1.5 8.5"/>'),
  link: helpSvg('<path d="M10 14a4 4 0 0 1 0-6l2-2a4 4 0 0 1 6 6l-1 1"/><path d="M14 10a4 4 0 0 1 0 6l-2 2a4 4 0 0 1-6-6l1-1"/>'),
  spark: helpSvg('<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>')
}
const HELP_MARK_ICONS = {
  账: HELP_ICONS.card,
  游: HELP_ICONS.gamepad,
  礼: HELP_ICONS.gift,
  日: HELP_ICONS.calendar,
  全: HELP_ICONS.select,
  签: HELP_ICONS.shield,
  号: HELP_ICONS.hash,
  开: HELP_ICONS.toggleOn,
  停: HELP_ICONS.toggleOff,
  订: HELP_ICONS.bell,
  单: HELP_ICONS.target,
  消: HELP_ICONS.bellOff,
  览: HELP_ICONS.list,
  查: HELP_ICONS.search,
  空: HELP_ICONS.xCircle,
  更: HELP_ICONS.refresh,
  删: HELP_ICONS.trash,
  态: HELP_ICONS.activity,
  入: HELP_ICONS.download,
  授: HELP_ICONS.key,
  同: HELP_ICONS.refresh,
  撤: HELP_ICONS.undo,
  绑: HELP_ICONS.link
}

function decorateHelpGroups(groups) {
  return groups.map(group => ({
    ...group,
    commands: group.commands.map(item => ({
      ...item,
      iconSvg: item.icon ? "" : (HELP_MARK_ICONS[item.mark] || HELP_ICONS.spark),
    })),
  }))
}

export function buildHelpCardData(
  communities = [],
  backgroundIndex,
  page = "main",
) {
  const communityCards = communities.map(item => {
    const id = item.id ?? item.communityId
    const meta = COMMUNITY_CARD_META[id] ?? {
      name: item.displayName ?? "游戏社区",
      theme: "default",
    }
    return {
      name: item.displayName ?? meta.name,
      icon: meta.icon,
      theme: meta.theme,
    }
  })

  const detailedGroups = [
      {
        name: "账号绑定",
        label: "ACCOUNT",
        summary: "四个社区，优先使用推荐登录方式",
        theme: "blue",
        commands: [
          {
            command: "#绑定签到 米游社",
            description: "扫码登录米游社",
            icon: COMMUNITY_CARD_META.miyoushe.icon,
            tag: "私聊",
          },
          {
            command: "#绑定签到 米游社 Cookie",
            description: "使用 Cookie 备用登录",
            icon: COMMUNITY_CARD_META.miyoushe.icon,
            tag: "私聊",
          },
          {
            command: "#绑定签到 森空岛",
            description: "手机号验证码登录",
            icon: COMMUNITY_CARD_META.skland.icon,
            tag: "私聊",
          },
          {
            command: "#绑定签到 森空岛 Token",
            description: "使用 Token 备用登录",
            icon: COMMUNITY_CARD_META.skland.icon,
            tag: "私聊",
          },
          {
            command: "#绑定签到 库街区",
            description: "本地验证文件 + 短信验证码",
            icon: COMMUNITY_CARD_META.kuro.icon,
            tag: "私聊",
          },
          {
            command: "#绑定签到 库街区 Token",
            description: "使用登录 JSON 或 Token 备用",
            icon: COMMUNITY_CARD_META.kuro.icon,
            tag: "私聊",
          },
          {
            command: "#绑定签到 塔吉多",
            description: "手机号验证码登录",
            icon: COMMUNITY_CARD_META.taygedo.icon,
            tag: "私聊",
          },
          {
            command: "#绑定签到 塔吉多 Token",
            description: "使用登录 JSON 备用",
            icon: COMMUNITY_CARD_META.taygedo.icon,
            tag: "私聊",
          },
        ],
      },
      {
        name: "查询与记录",
        label: "OVERVIEW",
        summary: "账号、游戏编号与每日奖励",
        theme: "violet",
        commands: [
          {
            command: "#签到账号",
            description: "查看社区账号与账号编号",
            mark: "账",
          },
          {
            command: "#签到游戏",
            description: "查看游戏角色与游戏编号",
            mark: "游",
          },
          {
            command: "#签到日志",
            description: "查看今天获得的签到道具",
            mark: "礼",
          },
          {
            command: "#签到日志 昨天",
            description: "也支持指定 YYYY-MM-DD",
            mark: "日",
          },
        ],
      },
      {
        name: "签到控制",
        label: "SCHEDULE",
        summary: "手动执行与自动任务开关",
        theme: "green",
        commands: [
          {
            command: "#全部签到",
            description: "立即执行所有已开启游戏",
            mark: "全",
          },
          {
            command: "#签到原神",
            description: "按名称签到该游戏全部角色",
            mark: "签",
          },
          {
            command: "#签到 <游戏编号>",
            description: "按卡片编号签到单个角色",
            mark: "号",
          },
          {
            command: "#开启签到 <游戏编号>",
            description: "开启指定游戏自动签到",
            mark: "开",
          },
          {
            command: "#关闭签到 <游戏编号>",
            description: "暂停指定游戏自动签到",
            mark: "停",
          },
        ],
      },
      {
        name: "前瞻兑换码",
        label: "REDEEM CODES",
        summary: "仅国服官方来源，发现新码后私聊通知",
        theme: "cyan",
        commands: [
          {
            command: "#订阅前瞻兑换码",
            description: "订阅全部受支持的国服游戏",
            mark: "订",
          },
          {
            command: "#订阅前瞻兑换码 原神",
            description: "只订阅指定游戏",
            mark: "单",
          },
          {
            command: "#取消订阅前瞻兑换码 原神",
            description: "取消指定游戏订阅",
            mark: "消",
          },
          {
            command: "#订阅前瞻兑换码状态",
            description: "用图片卡片查看各游戏订阅状态",
            mark: "览",
          },
          {
            command: "#签到兑换码 原神",
            description: "立即查询当前前瞻兑换码",
            mark: "查",
          },
          {
            command: "#取消全部兑换码订阅",
            description: "清空全部游戏订阅",
            mark: "空",
          },
        ],
      },
      {
        name: "维护与安全",
        label: "MAINTENANCE",
        summary: "插件更新、账号解绑与安全提示",
        theme: "orange",
        commands: [
          {
            command: "#插件更新agame",
            description: "从当前 GitHub / Gitee 仓库更新",
            mark: "更",
            tag: "主人",
          },
          {
            command: "#删除签到账号 <账号编号>",
            description: "删除账号及其全部游戏配置",
            mark: "删",
            tag: "需确认",
          },
        ],
        note: "账号编号来自 #签到账号；游戏编号来自 #签到游戏，请勿混用。",
      },
      {
        name: "登录共享",
        label: "ACCOUNT BRIDGE",
        summary: "经授权让原神、星铁和绝区零复用普通 Cookie",
        theme: "violet",
        commands: [
          {
            command: "#登录共享状态",
            description: "检查插件、授权与同步状态",
            mark: "态",
          },
          {
            command: "#导入插件登录",
            description: "主动从 genshin 导入并在线验证",
            mark: "入",
            tag: "私聊",
          },
          {
            command: "#授权 genshin 登录共享",
            description: "允许导出普通 Cookie，不含高级权限",
            mark: "授",
            tag: "私聊",
          },
          {
            command: "#同步插件登录",
            description: "同步到 genshin，星铁和绝区零随之复用",
            mark: "同",
            tag: "私聊",
          },
          {
            command: "#撤销授权 genshin 登录共享",
            description: "停止同步，不删除插件现有登录",
            mark: "撤",
            tag: "私聊",
          },
        ],
        note: "首次发现两边凭证不同会拒绝覆盖；可导入现有登录，或明确确认覆盖。",
      },
  ]

  const mainGroups = [
    {
      name: "快速开始",
      label: "QUICK START",
      summary: "绑定、查看游戏、立即签到",
      theme: "blue",
      commands: [
        {
          command: "#绑定签到 <社区>",
          description: "私聊绑定米游社、森空岛、库街区或塔吉多",
          mark: "绑",
        },
        {
          command: "#签到游戏",
          description: "查看游戏角色和可操作编号",
          mark: "游",
        },
        {
          command: "#全部签到",
          description: "立即执行全部已开启游戏",
          mark: "签",
        },
      ],
    },
    {
      name: "日常使用",
      label: "DAILY",
      summary: "签到、账号与奖励记录",
      theme: "green",
      commands: [
        {
          command: "#签到 <游戏名/编号>",
          description: "手动签到指定游戏或角色",
          mark: "签",
        },
        {
          command: "#签到日志",
          description: "查看今天获得的签到奖励",
          mark: "礼",
        },
        {
          command: "#签到账号",
          description: "查看已绑定社区账号",
          mark: "账",
        },
      ],
    },
    {
      name: "更多帮助",
      label: "MORE",
      summary: "需要时再打开详细说明",
      theme: "violet",
      commands: [
        {
          command: "#签到帮助 绑定",
          description: "登录方式与备用凭证",
          mark: "绑",
        },
        {
          command: "#签到帮助 兑换码",
          description: "订阅、查询与状态命令",
          mark: "码",
        },
        {
          command: "#签到帮助 管理",
          description: "开关、日志、删除与更新",
          mark: "管",
        },
      ],
    },
  ]

  const pages = {
    main: {
      helpTitle: "签到助手",
      helpSubtitle: "只看常用操作 · 详细说明按需打开",
      groups: mainGroups,
    },
    binding: {
      helpTitle: "账号绑定帮助",
      helpSubtitle: "四个社区的推荐与备用登录方式",
      groups: [detailedGroups[0]],
    },
    codes: {
      helpTitle: "兑换码帮助",
      helpSubtitle: "国服官方前瞻 · 仅通知、不自动兑换",
      groups: [detailedGroups[3]],
    },
    management: {
      helpTitle: "签到管理帮助",
      helpSubtitle: "账号、游戏、日志、开关与维护",
      groups: [detailedGroups[1], detailedGroups[2], detailedGroups[4], detailedGroups[5]],
    },
  }
  const selected = pages[page] ?? pages.main

  return {
    imgType: "png",
    background: selectCardBackground(backgroundIndex),
    version: getHelpVersion(),
    lensMap: getHelpLensMap(),
    communityCount: communityCards.length,
    communities: communityCards,
    helpTitle: selected.helpTitle,
    helpSubtitle: selected.helpSubtitle,
    groups: decorateHelpGroups(selected.groups),
    copyright: "Created By A-game_checkin",
  }
}

function formatShanghaiTime(value) {
  if (!value) return "请尽快兑换"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return "请尽快兑换"
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date)
}

export function buildCodeCardData(batch, backgroundIndex) {
  const codes = batch.codes ?? []
  return {
    imgType: "png",
    background: selectCardBackground(
      Number.isInteger(backgroundIndex) ? backgroundIndex : 0,
    ),
    gameName: batch.gameName ?? codes[0]?.gameName ?? "游戏",
    gameIcon: GAME_CARD_ICONS[batch.gameName ?? codes[0]?.gameName],
    title: codes[0]?.title ?? "国服前瞻特别节目",
    codeCount: codes.length,
    codes: codes.map(item => ({
      code: item.code,
      rewards: item.rewards?.length
        ? item.rewards.join("、")
        : "奖励以游戏内邮件为准",
      expiresText: formatShanghaiTime(item.expiresAt),
    })),
    sourceText:
      codes[0]?.sourceLabel ?? "米哈游 / 米游社国服官方活动",
    copyright: "Created By A-game_checkin",
  }
}

export function buildCodeSubscriptionCardData(items, backgroundIndex) {
  const games = items.map(item => ({
    gameKey: item.gameKey,
    gameName: item.gameName,
    gameIcon: GAME_CARD_ICONS[item.gameName],
    enabled: Boolean(item.enabled),
    stateText: item.enabled ? "已订阅" : "未订阅",
    stateClass: item.enabled ? "enabled" : "disabled",
  }))
  return {
    imgType: "png",
    background: selectCardBackground(
      Number.isInteger(backgroundIndex) ? backgroundIndex : 0,
    ),
    subscribedCount: games.filter(game => game.enabled).length,
    gameCount: games.length,
    games,
    copyright: "Created By A-game_checkin",
  }
}

export function formatCodeNotification(batch) {
  if (!batch?.codes?.length) return `${batch?.gameName ?? "游戏"}暂无前瞻兑换码。`
  const lines = batch.codes.flatMap((item, index) => [
    `${index + 1}. ${item.code}`,
    item.rewards?.length ? `奖励：${item.rewards.join("、")}` : null,
    `有效期：${formatShanghaiTime(item.expiresAt)}`,
  ].filter(Boolean))
  return [
    `${batch.gameName}国服前瞻兑换码`,
    batch.codes[0]?.title,
    "",
    ...lines,
    "",
    "请复制兑换码前往游戏内使用，本插件不会自动兑换。",
  ].filter(Boolean).join("\n")
}

export function formatBatchResult(batch, title = "游戏签到结果") {
  if (!batch?.length) return `${title}\n没有可执行的签到游戏。`
  const lines = batch.map(item => {
    const icon = LABELS[item.kind] ?? "•"
    const rewards = item.rewards ?? (item.reward ? [item.reward] : [])
    const reward = rewards.length
      ? `，奖励：${rewards
          .map(entry => `${entry.name} × ${entry.count ?? 1}`)
          .join("、")}`
      : ""
    const reason = item.reason ? `（${item.reason}）` : ""
    const monthly = monthlyCheckinText(item)
    return (
      `${icon} ${item.targetName}：${resultText(item.kind)}${reward}${reason}` +
      `${monthly ? `，${monthly}` : ""}`
    )
  })
  return `${title}\n${lines.join("\n")}`
}

export function formatCheckinLogs(logs, date) {
  const title = date ? `签到奖励记录（${date}）` : "签到奖励记录"
  if (!logs?.length) return `${title}\n暂无签到奖励记录。`
  const lines = logs.map((item, index) => {
    const icon = LABELS[item.resultKind] ?? "•"
    const rewards = item.rewards ?? (item.reward ? [item.reward] : [])
    let detail
    if (rewards.length) {
      detail = rewards
        .map(reward => `${reward.name} × ${reward.count ?? 1}`)
        .join("、")
    } else if (["success", "already-done"].includes(item.resultKind)) {
      detail = item.trigger === "unknown"
        ? "历史记录未保存道具详情"
        : "未获取到道具详情"
    } else {
      detail = `未获得奖励${item.reason ? `（${item.reason}）` : ""}`
    }
    const monthly = monthlyCheckinText(item)
    return (
      `${index + 1}. ${icon} ${item.targetName}\n` +
      `   ${detail}${monthly ? `；${monthly}` : ""}`
    )
  })
  return `${title}\n${lines.join("\n")}`
}

export function buildRewardCardData(logs, date, options = {}) {
  const groupMap = new Map()
  let successCount = 0

  for (const item of logs) {
    const successful = ["success", "already-done"].includes(item.resultKind)
    if (successful) successCount += 1
    const community = COMMUNITY_CARD_META[item.communityId] ?? {
      name: "游戏社区",
      theme: "default",
    }
    const group = groupMap.get(item.communityId) ?? {
      ...community,
      records: [],
    }
    const [gameName, ...playerParts] = String(item.targetName ?? "游戏角色").split(" · ")
    const rewards = item.rewards ?? (item.reward ? [item.reward] : [])
    group.records.push({
      gameName,
      gameIcon: GAME_CARD_ICONS[gameName],
      playerName: playerParts.join(" · ") || "已绑定角色",
      status: resultText(item.resultKind),
      statusIcon: successful ? "✓" : "!",
      statusClass: successful ? "success" : "failure",
      monthlyText: monthlyCheckinText(item),
      rewards: rewards.map(reward => {
        const legacyArknightsIcon = gameName === "明日方舟"
          ? localArknightsRewardIcon(reward, { allowNameOnly: true })
          : undefined
        const icon = legacyArknightsIcon ?? reward.icon
        return {
          name: reward.name,
          count: reward.count ?? 1,
          icon,
          localIcon: String(icon ?? "").startsWith("reward/"),
        }
      }),
      emptyText: successful
        ? item.trigger === "unknown"
          ? "历史记录未保存道具详情"
          : "本次未获取到道具详情"
        : item.reason || "本次未获得奖励",
    })
    groupMap.set(item.communityId, group)
  }

  return {
    imgType: "png",
    background: selectCardBackground(options.backgroundIndex),
    date,
    kicker: options.kicker ?? "今日奖励一览",
    title: options.title ?? "每日签到奖励",
    dateText: options.dateText ?? `${date} · 奖励已存入背包`,
    successCount,
    totalCount: logs.length,
    groups: [...groupMap.values()],
    copyright: "Created By A-game_checkin",
  }
}

export function resultText(kind) {
  return {
    success: "签到成功",
    "already-done": "今日已签到",
    "auth-expired": "登录失效",
    "risk-control": "触发风控",
    retryable: "暂时失败",
    "permanent-failure": "签到失败",
    skipped: "已跳过",
  }[kind] ?? kind
}
