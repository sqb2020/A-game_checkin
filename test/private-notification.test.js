import assert from "node:assert/strict"
import test from "node:test"

import { preparePrivateMessage } from "../lib/notification/private.js"

test("scheduled Base64 images use the temporary HTTP file service", async () => {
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

  const prepared = await preparePrivateMessage(source, bot)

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

test("plain messages and remote images remain unchanged", async () => {
  const bot = {
    async fileToUrl() {
      assert.fail("fileToUrl should not be called")
    },
  }
  const text = "签到完成"
  const remote = { type: "image", file: "https://example.com/reward.png" }

  assert.equal(await preparePrivateMessage(text, bot), text)
  assert.equal(await preparePrivateMessage(remote, bot), remote)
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
  ], bot)

  assert.equal(prepared[0], text)
  assert.equal(prepared[1].file, "http://127.0.0.1:2536/File/card.png")
})
