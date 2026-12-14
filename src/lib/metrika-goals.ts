import { getCookieConsent } from "@/lib/cookie-consent";

export function sendMetrikaGoal(goalName: string): boolean {
  if (typeof window === "undefined") return false;
  if (!getCookieConsent()) return false;
  const ymId = process.env.NEXT_PUBLIC_YANDEX_METRIKA_ID;
  if (!ymId) return false;
  const w = window as typeof window & { ym?: (...args: unknown[]) => void };
  if (typeof w.ym !== "function") return false;
  w.ym(Number(ymId), "reachGoal", goalName);
  return true;
}

export function sendMetrikaGoalOnce(goalName: string, eventId: string): boolean {
  if (typeof window === "undefined") return false;
  const storageKey = `metrika:${goalName}:${eventId}`;
  try {
    if (window.sessionStorage.getItem(storageKey)) return false;
  } catch {}
  if (!sendMetrikaGoal(goalName)) return false;
  try {
    window.sessionStorage.setItem(storageKey, "1");
  } catch {}
  return true;
}
