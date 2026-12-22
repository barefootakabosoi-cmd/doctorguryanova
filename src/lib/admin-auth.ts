// Server-side admin authentication check
// Extracted from middleware for use in API routes

export function isAdminAuthorized(req: { headers: { get: (name: string) => string | null } }): boolean {
  const adminUser = process.env.ADMIN_USER;
  const adminPass = process.env.ADMIN_PASS;
  const apiSecret = process.env.ADMIN_API_SECRET;

  if (!adminUser || !adminPass) return false;

  const authHeader = req.headers.get("authorization") || "";

  if (apiSecret && authHeader === `Bearer ${apiSecret}`) return true;

  if (!authHeader.startsWith("Basic ")) return false;
  const encoded = authHeader.slice(6);
  let decoded: string;
  try {
    decoded = atob(encoded);
  } catch {
    return false;
  }
  const colonIdx = decoded.indexOf(":");
  if (colonIdx < 0) return false;
  const user = decoded.slice(0, colonIdx);
  const pass = decoded.slice(colonIdx + 1);
  return user === adminUser && pass === adminPass;
}
