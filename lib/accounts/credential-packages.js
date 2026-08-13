export const CREDENTIAL_KINDS = Object.freeze(["basic", "device", "refresh", "advanced"])

export function splitCredential(communityId, credential) {
  const source = { ...credential }
  switch (communityId) {
    case "miyoushe":
      return compact({
        basic: { cookie: source.cookie },
        device: { deviceId: source.deviceId },
      })
    case "skland":
      return compact({ basic: { token: source.token } })
    case "kuro":
      return compact({
        basic: { userId: source.userId, token: source.token },
        device: { deviceCode: source.deviceCode },
      })
    case "taygedo":
      return compact({
        basic: {
          uid: source.uid,
          accessToken: source.accessToken,
          refreshedAt: source.refreshedAt,
        },
        device: { deviceId: source.deviceId },
        refresh: { refreshToken: source.refreshToken },
      })
    default:
      return compact({ basic: source })
  }
}

export function composeCredential(communityId, packages) {
  const merged = Object.assign(
    {},
    packages.basic ?? {},
    packages.device ?? {},
    packages.refresh ?? {},
  )
  if (communityId === "skland" && Object.keys(merged).length === 1) return merged
  return merged
}

function compact(packages) {
  return Object.fromEntries(
    Object.entries(packages).filter(([, value]) =>
      Object.values(value).some(item => item !== undefined && item !== null && item !== ""),
    ),
  )
}
