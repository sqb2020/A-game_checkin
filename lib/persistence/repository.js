export class AccountRepository {
  async read() {
    throw new Error("AccountRepository.read() 尚未实现")
  }

  async transaction(_mutator) {
    throw new Error("AccountRepository.transaction() 尚未实现")
  }

  async healthCheck() {
    return { ok: true }
  }

  async close() {}
}

export function assertAccountRepository(repository) {
  for (const method of ["read", "transaction", "healthCheck", "close"]) {
    if (typeof repository?.[method] !== "function") {
      throw new TypeError(`账号 Repository 缺少 ${method}() 方法`)
    }
  }
  return repository
}
