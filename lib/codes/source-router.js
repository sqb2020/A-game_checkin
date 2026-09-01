export class CodeSourceRouter {
  constructor(sources, {
    retryAttempts = 2,
    retryDelayMs = 400,
    sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  } = {}) {
    this.sources = sources
    this.retryAttempts = retryAttempts
    this.retryDelayMs = retryDelayMs
    this.sleep = sleep
  }

  sourceFor(gameKey) {
    return this.sources.find(source => source.supports(gameKey))
  }

  async list(gameKey) {
    const source = this.sourceFor(gameKey)
    if (!source) throw new Error(`没有可用的兑换码数据源：${gameKey}`)
    return source.list(gameKey)
  }

  retryable(error) {
    return (
      error?.name === "AbortError" ||
      error instanceof TypeError ||
      /fetch failed|aborted|timeout|timed out|HTTP (?:408|425|429|5\d\d)/i.test(
        String(error?.message ?? error),
      )
    )
  }

  diagnostic(error) {
    const message = error?.message || String(error)
    const code = error?.cause?.code
    return code && !message.includes(code) ? `${message}（${code}）` : message
  }

  async listWithRetry(gameKey) {
    let lastError
    for (let attempt = 1; attempt <= this.retryAttempts; attempt++) {
      try {
        return await this.list(gameKey)
      } catch (error) {
        lastError = error
        if (!this.retryable(error) || attempt === this.retryAttempts) break
        await this.sleep(this.retryDelayMs * attempt)
      }
    }
    throw lastError
  }

  async listAll(gameKeys) {
    const items = []
    const errors = []
    // Providers share hosts and anonymous rate limits. Polling every game in
    // parallel caused intermittent undici `fetch failed` errors on the bot.
    for (const gameKey of gameKeys) {
      try {
        items.push(...await this.listWithRetry(gameKey))
      } catch (error) {
        errors.push({
          gameKey,
          message: this.diagnostic(error),
        })
      }
    }
    return { items, errors }
  }
}
