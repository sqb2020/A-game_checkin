let privateImageSequence = 0

function isInlineImage(file) {
  return Buffer.isBuffer(file) ||
    (typeof file === "string" && file.startsWith("base64://"))
}

/**
 * Only these adapters fetch image URLs from Yunzai's local file service
 * themselves. OneBotv11 / icqq serialize whole Base64 payloads into their
 * WebSocket request, which can make PMHQ time out even though rendering
 * worked — converting to a temporary HTTP URL lets the local protocol end
 * download the image instead.
 *
 * Remote adapters (QQBot official API, Milky, Satori, ...) resolve image URLs
 * from their own servers, where a localhost URL is unreachable — for those the
 * inline image must stay so the adapter uploads it itself (image bed / media
 * upload), otherwise the message arrives with a broken image.
 */
const LOCAL_FETCH_PATTERN = /onebot|icqq|^qq$/i

/** Whether the given adapter (name or id) fetches image URLs locally. */
export function adapterFetchesLocally(adapter) {
  return LOCAL_FETCH_PATTERN.test(String(adapter || ""))
}

/** Best-effort adapter identifier for a bot instance. */
export function adapterOf(bot, botId) {
  if (!botId) return ""
  const adapter = bot?.bots?.[botId]?.adapter
  return String(adapter?.name || adapter?.id || "")
}

/**
 * Prepare an outgoing notification message.
 *
 * Inline images are converted to TRSS-Yunzai's temporary HTTP file service
 * only for adapters that download image URLs locally (OneBotv11 / icqq).
 * Everything else (plain text, remote URLs, remote adapters) is returned
 * unchanged, keeping the original segment object identity.
 */
export async function preparePrivateMessage(message, bot = globalThis.Bot, adapter = "") {
  if (Array.isArray(message)) {
    return Promise.all(message.map(item => preparePrivateMessage(item, bot, adapter)))
  }
  if (!message || typeof message !== "object" || message.type !== "image") {
    return message
  }

  const nested = message.data && typeof message.data === "object"
  const data = nested ? message.data : message
  if (!isInlineImage(data.file) || typeof bot?.fileToUrl !== "function") {
    return message
  }
  if (!adapterFetchesLocally(adapter)) {
    return message
  }

  privateImageSequence = (privateImageSequence + 1) % 100000
  const name = `a-game-checkin-${Date.now()}-${privateImageSequence}.png`
  const url = await bot.fileToUrl(data.file, {
    name,
    time: 5 * 60 * 1000,
    times: 5,
  })
  const prepared = { ...data, file: String(url) }
  return nested ? { ...message, data: prepared } : prepared
}

export async function notifyPrivateUser(user, message) {
  const bot = globalThis.Bot
  const adapter = adapterOf(bot, user?.botId)
  const prepared = await preparePrivateMessage(message, bot, adapter)
  if (bot?.sendFriendMsg && user.botId) {
    return bot.sendFriendMsg(user.botId, user.userId, prepared)
  }
  if (bot?.pickUser) {
    return bot.pickUser(user.userId).sendMsg(prepared)
  }
  throw new Error("当前 Yunzai 适配器不支持主动私聊通知")
}
