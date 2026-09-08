const SKLAND_WEB_URL = "https://www.skland.com/"
const DEVICE_TTL_MS = 6 * 86400000

async function generateOfficialDeviceId() {
  const { default: puppeteer } = await import("puppeteer")
  const browser = await puppeteer.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  })
  try {
    const page = await browser.newPage()
    await page.goto(SKLAND_WEB_URL, {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    })
    await page.waitForFunction(
      () => window.SMSdk?.getDeviceId?.().startsWith("B"),
      { timeout: 30000 },
    )
    const deviceId = await page.evaluate(() => window.SMSdk.getDeviceId())
    if (!/^B\S{20,}$/.test(deviceId)) {
      throw new Error("森空岛未返回有效设备指纹")
    }
    return deviceId
  } finally {
    await browser.close()
  }
}

export class SklandDeviceIdentity {
  constructor({
    generateImpl = generateOfficialDeviceId,
    ttlMs = DEVICE_TTL_MS,
  } = {}) {
    this.generateImpl = generateImpl
    this.ttlMs = ttlMs
    this.deviceId = ""
    this.expiresAt = 0
    this.pending = null
  }

  async get() {
    if (this.deviceId && Date.now() < this.expiresAt) return this.deviceId
    if (this.pending) return this.pending
    this.pending = (async () => {
      const deviceId = String(await this.generateImpl())
      if (!/^B\S{20,}$/.test(deviceId)) {
        throw new Error("森空岛设备指纹无效")
      }
      this.deviceId = deviceId
      this.expiresAt = Date.now() + this.ttlMs
      return deviceId
    })()
    try {
      return await this.pending
    } catch (error) {
      throw new Error(`森空岛设备指纹生成失败：${error.message}`)
    } finally {
      this.pending = null
    }
  }

  invalidate() {
    this.deviceId = ""
    this.expiresAt = 0
  }
}

export const sklandDeviceIdentity = new SklandDeviceIdentity()

export { generateOfficialDeviceId }
