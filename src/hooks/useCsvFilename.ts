import { useAuth } from "@/app/AuthProvider";

export function useCsvFilename() {
  const { tenant } = useAuth();
  return (filename: string) => tenant?.isPractice === true && !filename.startsWith("practice-only-") ? "practice-only-" + filename : filename;
}
