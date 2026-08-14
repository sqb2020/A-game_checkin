import assert from "node:assert/strict"
import test from "node:test"
import {
  CredentialBroker,
  CredentialCapabilityError,
} from "../lib/accounts/credential-broker.js"
import { CredentialVault } from "../lib/secrets/vault.js"
import { splitCredential } from "../lib/accounts/credential-packages.js"

function setup() {
  const vault = new CredentialVault(
    () => Buffer.alloc(32, 11).toString("base64"),
    { keyIdSource: () => "test-key" },
  )
  return { vault, broker: new CredentialBroker({ vault }) }
}

test("CredentialBroker splits Taygedo login and composes only internal check-in capability", () => {
  const { broker } = setup()
  const account = {
    id: "account-1",
    communityId: "taygedo",
    credentialStatus: "valid",
    credentialBundles: {},
  }
  account.credentialBundles = broker.seal(account, {
    uid: "uid-1",
    accessToken: "access-secret",
    refreshToken: "refresh-secret",
    deviceId: "device-secret",
    refreshedAt: 123,
  })

  assert.deepEqual(Object.keys(account.credentialBundles).sort(), ["basic", "device", "refresh"])
  for (const bundle of Object.values(account.credentialBundles)) {
    assert.equal(bundle.ciphertext.includes("secret"), false)
    assert.equal(bundle.formatVersion, 2)
    assert.equal(bundle.keyId, "test-key")
    assert.match(bundle.fingerprint, /^[a-f0-9]{64}$/)
  }
  const result = broker.request({
    requester: "A-game-checkin",
    account,
    capability: "checkin.execute",
  })
  assert.deepEqual(result.credential, {
    uid: "uid-1",
    accessToken: "access-secret",
    refreshedAt: 123,
    deviceId: "device-secret",
    refreshToken: "refresh-secret",
  })
  assert.equal(result.upgradedBundles, null)
})

test("CredentialBroker upgrades a legacy aggregate without creating advanced permission", () => {
  const { vault, broker } = setup()
  const account = {
    id: "account-2",
    communityId: "miyoushe",
    credentialStatus: "valid",
    credential: vault.encryptLegacy({ cookie: "cookie-secret", deviceId: "device-id" }),
  }
  const result = broker.request({
    requester: "A-game-checkin",
    account,
    capability: "checkin.execute",
  })

  assert.deepEqual(result.credential, { cookie: "cookie-secret", deviceId: "device-id" })
  assert.deepEqual(Object.keys(result.upgradedBundles).sort(), ["basic", "device"])
  assert.equal(Object.hasOwn(result.upgradedBundles, "advanced"), false)
})

test("CredentialBroker denies external callers and missing advanced capability", () => {
  const { broker } = setup()
  const account = {
    id: "account-3",
    communityId: "miyoushe",
    credentialBundles: {},
  }
  account.credentialBundles = broker.seal(account, {
    cookie: "cookie-secret",
    deviceId: "device-id",
  })

  assert.throws(
    () => broker.request({ requester: "unknown", account, capability: "checkin.execute" }),
    CredentialCapabilityError,
  )
  assert.throws(
    () => broker.request({ requester: "A-game-checkin", account, capability: "authkey.issue" }),
    error => error.code === "CREDENTIAL_PACKAGE_MISSING",
  )
  assert.deepEqual(
    broker.request({
      requester: "A-game-checkin:compat-bridge",
      account,
      capability: "credential.compat.export",
    }).credential,
    { cookie: "cookie-secret", deviceId: "device-id" },
  )
  assert.throws(
    () => broker.request({
      requester: "StarRail-plugin",
      account,
      capability: "credential.compat.export",
    }),
    CredentialCapabilityError,
  )
})

test("community credential split keeps secrets in their minimum packages", () => {
  assert.deepEqual(splitCredential("miyoushe", {
    cookie: "cookie",
    deviceId: "device",
  }), {
    basic: { cookie: "cookie" },
    device: { deviceId: "device" },
  })
  assert.deepEqual(splitCredential("skland", { token: "token" }), {
    basic: { token: "token" },
  })
  assert.deepEqual(splitCredential("kuro", {
    userId: "uid",
    token: "token",
    deviceCode: "device",
  }), {
    basic: { userId: "uid", token: "token" },
    device: { deviceCode: "device" },
  })
  assert.deepEqual(splitCredential("taygedo", {
    uid: "uid",
    accessToken: "access",
    refreshToken: "refresh",
    deviceId: "device",
  }), {
    basic: { uid: "uid", accessToken: "access", refreshedAt: undefined },
    device: { deviceId: "device" },
    refresh: { refreshToken: "refresh" },
  })
})
