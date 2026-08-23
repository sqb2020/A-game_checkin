let privateImageSequence = 0

function isInlineImage(file) {
  return Buffer.isBuffer(file) ||
    (typeof file === "string" && file.startsWith("base64://"))
}

/**
 * Convert large inline images to TRSS-Yunzai's temporary HTTP file service.
 * OneBot adapters otherwise serialize the whole Base64 payload into the
 * WebSocket request, which can make PMHQ time out even though rendering worked.
 */
export async function preparePrivateMessage(message, bot = globalThis.Bot) {
  if (Array.isArray(message)) {
    return Promise.all(message.map(item => preparePrivateMessage(item, bot)))
  }
  if (!message || typeof message !== "object" || message.type !== "image") {
    return message
  }

  const nested = message.data && typeof message.data === "object"
  const data = nested ? message.data : message
  if (!isInlineImage(data.file) || typeof bot?.fileToUrl !== "function") {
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
  const prepared = await preparePrivateMessage(message, bot)
  if (bot?.sendFriendMsg && user.botId) {
    return bot.sendFriendMsg(user.botId, user.userId, prepared)
  }
  if (bot?.pickUser) {
    return bot.pickUser(user.userId).sendMsg(prepared)
  }
  throw new Error("当前 Yunzai 适配器不支持主动私聊通知")
}
