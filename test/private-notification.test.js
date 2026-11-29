import assert from "node:assert/strict"
import test from "node:test"

import {
  adapterFetchesLocally,
  preparePrivateMessage,
} from "../lib/notification/private.js"

test("scheduled Base64 images use the temporary HTTP file service for local-fetch adapters", async () => {
  let received
  const bot = {
    async fileToUrl(file, options) {
      received = { file, options }
      return new URL("http://127.0.0.1:2536/File/reward.png?token=test")
    },
  }
  const source = {
    type: "image",
    data: { file: "base64://aGVsbG8=", cache: false },
  }

  const prepared = await preparePrivateMessage(source, bot, "OneBotv11")

  assert.equal(received.file, source.data.file)
  assert.match(received.options.name, /^a-game-checkin-\d+-\d+\.png$/)
  assert.equal(received.options.time, 5 * 60 * 1000)
  assert.equal(received.options.times, 5)
  assert.equal(
    prepared.data.file,
    "http://127.0.0.1:2536/File/reward.png?token=test",
  )
  assert.equal(prepared.data.cache, false)
  assert.equal(source.data.file, "base64://aGVsbG8=")
})

test("adapterFetchesLocally matches the local protocol ends only", () => {
  assert.equal(adapterFetchesLocally("OneBotv11"), true)
  assert.equal(adapterFetchesLocally("icqq"), true)
  assert.equal(adapterFetchesLocally("QQ"), true, "TRSS OneBotv11 adapter id")
  assert.equal(adapterFetchesLocally(""), false)
  assert.equal(adapterFetchesLocally("QQBot"), false)
  assert.equal(adapterFetchesLocally("Milky"), false)
  assert.equal(adapterFetchesLocally(undefined), false)
})

test("remote adapters keep the inline image so the adapter uploads it itself", async () => {
  const bot = {
    async fileToUrl() {
      assert.fail("fileToUrl must not be called for remote adapters")
    },
  }
  const source = {
    type: "image",
    data: { file: "base64://aGVsbG8=", cache: false },
  }

  for (const adapter of ["QQBot", "Milky", "Satori", "", undefined]) {
    const prepared = await preparePrivateMessage(source, bot, adapter)
    assert.equal(prepared.data.file, "base64://aGVsbG8=", `adapter=${adapter}`)
    assert.equal(prepared.data.cache, false, `adapter=${adapter}`)
  }
  // 原对象未被修改
  assert.equal(source.data.file, "base64://aGVsbG8=")
})

test("plain messages and remote images remain unchanged", async () => {
  const bot = {
    async fileToUrl() {
      assert.fail("fileToUrl should not be called")
    },
  }
  const text = "签到完成"
  const remote = { type: "image", file: "https://example.com/reward.png" }

  assert.equal(await preparePrivateMessage(text, bot, "OneBotv11"), text)
  assert.equal(await preparePrivateMessage(remote, bot, "OneBotv11"), remote)
})

test("image arrays are normalized without changing text segments", async () => {
  const bot = {
    async fileToUrl() {
      return "http://127.0.0.1:2536/File/card.png"
    },
  }
  const text = { type: "text", data: { text: "结果" } }
  const prepared = await preparePrivateMessage([
    text,
    { type: "image", file: Buffer.from("image") },
  ], bot, "OneBotv11")

  assert.equal(prepared[0], text)
  assert.equal(prepared[1].file, "http://127.0.0.1:2536/File/card.png")
})
