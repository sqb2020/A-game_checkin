export class LoginService {
  constructor({ registry }) {
    this.registry = registry
  }

  async prepare(communityId, credentialInput) {
    const adapter = this.registry.get(communityId)
    const credential = adapter.normalizeCredential
      ? adapter.normalizeCredential(credentialInput)
      : credentialInput
    const profile = await adapter.validateCredential(credential)
    const targets = await adapter.discoverTargets(credential)
    if (!targets.length) throw new Error("该社区账号下未发现可签到的游戏角色")
    return { adapter, credential, profile, targets }
  }
}
