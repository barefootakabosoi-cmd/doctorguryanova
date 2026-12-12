const CONSENT_KEY = "cookieConsent";
const CONSENT_EVENT = "cookie-consent-accepted";

export function getCookieConsent(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return localStorage.getItem(CONSENT_KEY) === "true";
  } catch {
    return false;
  }
}

export function setCookieConsent(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(CONSENT_KEY, "true");
  } catch {
    return;
  }
  window.dispatchEvent(new Event(CONSENT_EVENT));
}

export function onConsent(cb: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(CONSENT_EVENT, cb);
  return () => window.removeEventListener(CONSENT_EVENT, cb);
}
