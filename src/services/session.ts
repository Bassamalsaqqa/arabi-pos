export const SESSION_KEYS = {
  tenant: "pos.currentTenantId",
  store: "pos.currentStoreId",
  user: "pos.currentUserId",
  rememberedCompany: "pos.rememberedCompanyCode",
} as const;

export class TenantSuspendedError extends Error {
  constructor() {
    super("auth/tenant-suspended");
    this.name = "TenantSuspendedError";
  }
}

export class InvalidCredentialsError extends Error {
  constructor() {
    super("auth/invalid-credentials");
    this.name = "InvalidCredentialsError";
  }
}
