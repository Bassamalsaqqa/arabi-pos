import { useSearchParams } from "react-router-dom";

/** Keep document selections bookmarkable. Only safe record keys go into API paths. */
export function useRecordParam(name: string) {
  const [params, setParams] = useSearchParams();
  const value = params.get(name);
  const selected = value && /^[A-Za-z0-9_-]{1,40}$/.test(value) ? value : undefined;
  const select = (id?: string) => {
    const next = new URLSearchParams(params);
    if (id) next.set(name, id);
    else next.delete(name);
    setParams(next, { replace: true, preventScrollReset: true });
  };
  return [selected, select] as const;
}
