import { useAuth } from "@/app/AuthProvider";

export function useCsvFilename() {
  const { tenant } = useAuth();
  return (filename: string) => tenant?.isPractice === true ? "practice-only-" + filename : filename;
}
