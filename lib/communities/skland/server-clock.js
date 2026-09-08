const CLOCK_ERROR_PATTERN = /请勿修改设备(?:本地)?时间|设备时间(?:异常|错误)/

export class SklandServerClock {
  constructor() {
    this.offsetMs = 0
  }

  observe(dateHeader, startedAt = Date.now(), finishedAt = Date.now()) {
    const serverSecond = Date.parse(String(dateHeader ?? ""))
    if (!Number.isFinite(serverSecond)) return false

    const midpoint = (Number(startedAt) + Number(finishedAt)) / 2
    // HTTP Date only has second precision. Use the middle of that second to
    // avoid retaining an avoidable ~1 second error after synchronization.
    this.offsetMs = serverSecond + 500 - midpoint
    return true
  }

  timestamp() {
    // Staying one second behind is accepted by Skland and avoids crossing the
    // server's future-time boundary while a request is being assembled.
    return String(Math.floor((Date.now() + this.offsetMs) / 1000) - 1)
  }
}

export function isSklandClockError(payload) {
  return CLOCK_ERROR_PATTERN.test(
    String(payload?.message ?? payload?.msg ?? payload ?? ""),
  )
}

export const sklandServerClock = new SklandServerClock()
