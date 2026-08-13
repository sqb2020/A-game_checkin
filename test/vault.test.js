import assert from "node:assert/strict"
import test from "node:test"
import { CredentialVault } from "../lib/secrets/vault.js"

test("CredentialVault encrypts and decrypts without exposing plaintext", () => {
  const key = Buffer.alloc(32, 7).toString("base64")
  const vault = new CredentialVault(() => key)
  const credential = { cookie: "ltuid=123;cookie_token=secret" }
  const encrypted = vault.encrypt(credential)

  assert.equal(encrypted.includes("cookie_token"), false)
  assert.deepEqual(vault.decrypt(encrypted), credential)
})

test("CredentialVault rejects a wrong key", () => {
  const encrypted = new CredentialVault(() => Buffer.alloc(32, 1).toString("base64"))
    .encrypt({ token: "secret" })
  const wrongVault = new CredentialVault(() => Buffer.alloc(32, 2).toString("base64"))
  assert.throws(() => wrongVault.decrypt(encrypted))
})

test("CredentialVault v2 binds ciphertext to account package context", () => {
  const vault = new CredentialVault(
    () => Buffer.alloc(32, 7).toString("base64"),
    { keyIdSource: () => "key-2026" },
  )
  const context = {
    accountId: "account-1",
    communityId: "miyoushe",
    kind: "basic",
    formatVersion: 2,
  }
  const value = { cookie: "secret-cookie" }
  const encrypted = vault.encrypt(value, context)

  assert.equal(encrypted.includes("secret-cookie"), false)
  assert.deepEqual(vault.metadata(encrypted), {
    version: 2,
    keyId: "key-2026",
    algorithm: "A256GCM",
  })
  assert.deepEqual(vault.decrypt(encrypted, context), value)
  assert.throws(
    () => vault.decrypt(encrypted, { ...context, accountId: "account-2" }),
    /auth|authenticate|Unsupported state/i,
  )
  assert.throws(
    () => vault.decrypt(encrypted, { ...context, kind: "advanced" }),
    /auth|authenticate|Unsupported state/i,
  )
})

test("CredentialVault reads an older key ID and writes only the current key", () => {
  const oldKey = Buffer.alloc(32, 8).toString("base64")
  const newKey = Buffer.alloc(32, 9).toString("base64")
  const context = {
    accountId: "account-1",
    communityId: "miyoushe",
    kind: "basic",
    formatVersion: 2,
  }
  const oldVault = new CredentialVault(() => oldKey, { keyIdSource: () => "old" })
  const ciphertext = oldVault.encrypt({ cookie: "secret" }, context)
  const legacyCiphertext = oldVault.encryptLegacy({ cookie: "legacy-secret" })
  const rotated = new CredentialVault(
    () => newKey,
    {
      keyIdSource: () => "new",
      oldKeysSource: () => JSON.stringify({ old: oldKey }),
    },
  )

  assert.deepEqual(rotated.decrypt(ciphertext, context), { cookie: "secret" })
  assert.deepEqual(rotated.decrypt(legacyCiphertext), { cookie: "legacy-secret" })
  assert.equal(rotated.metadata(rotated.encrypt({ cookie: "new" }, context)).keyId, "new")
})

test("CredentialVault fingerprints normalized credentials with a keyed digest", () => {
  const vault = new CredentialVault(() => Buffer.alloc(32, 10).toString("base64"))
  const left = vault.fingerprint({ token: "secret", uid: "1" })
  const reordered = vault.fingerprint({ uid: "1", token: "secret" })
  const changed = vault.fingerprint({ uid: "1", token: "other" })

  assert.equal(left, reordered)
  assert.notEqual(left, changed)
  assert.match(left, /^[a-f0-9]{64}$/)
})
