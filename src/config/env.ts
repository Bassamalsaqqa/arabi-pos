export type AppEnvironment = "development" | "demo" | "staging" | "production" | "test";
export type ApiMode = "mock" | "remote";

export interface RuntimeConfig {
  appEnvironment: AppEnvironment;
  apiMode: ApiMode;
  apiBaseUrl: string;
  isProduction: boolean;
  isDemo: boolean;
}

const APP_ENVIRONMENTS: AppEnvironment[] = ["development", "demo", "staging", "production", "test"];
const API_MODES: ApiMode[] = ["mock", "remote"];

function oneOf<T extends string>(value: string | undefined, allowed: readonly T[], fallback: T, name: string): T {
  const resolved = value || fallback;
  if (!allowed.includes(resolved as T)) {
    throw new Error(`${name} must be one of: ${allowed.join(", ")}`);
  }
  return resolved as T;
}

function normalizeBaseUrl(value: string | undefined) {
  const baseUrl = (value || "/api/v1").trim();
  if (!baseUrl) throw new Error("VITE_API_BASE_URL must not be empty");
  return baseUrl.replace(/\/$/, "");
}

export const runtimeConfig: RuntimeConfig = Object.freeze({
  appEnvironment: oneOf(import.meta.env.VITE_APP_ENV, APP_ENVIRONMENTS, import.meta.env.DEV ? "development" : "demo", "VITE_APP_ENV"),
  apiMode: oneOf(import.meta.env.VITE_API_MODE, API_MODES, "mock", "VITE_API_MODE"),
  apiBaseUrl: normalizeBaseUrl(import.meta.env.VITE_API_BASE_URL),
  isProduction: import.meta.env.VITE_APP_ENV === "production",
  isDemo: (import.meta.env.VITE_APP_ENV || (import.meta.env.DEV ? "development" : "demo")) === "demo",
});

if (runtimeConfig.isProduction && runtimeConfig.apiMode !== "remote") {
  throw new Error("Production builds must use VITE_API_MODE=remote");
}

