export function unavailableRemoteService<T extends object>(domain: string): T {
  return new Proxy({} as T, {
    get: (_target, property) => {
      if (property === "then") return undefined;
      return () => {
        throw new Error(`Remote API domain is not implemented: ${domain}.${String(property)}`);
      };
    },
  });
}
