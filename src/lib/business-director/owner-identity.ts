import { createHash, timingSafeEqual } from "node:crypto";

export type BusinessDirectorOwnerIdentity = {
  /** Stable pseudonymous subject; never contains the password. */
  subject: string;
  displayName: string;
};

function constantTimeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Business Director accepts only the human Basic Auth credential.
 * ADMIN_API_SECRET is intentionally excluded: machine/API credentials are
 * not owner identities and must never bootstrap or approve as the owner.
 */
export function getBusinessDirectorOwnerIdentity(
  request: { headers: { get(name: string): string | null } },
): BusinessDirectorOwnerIdentity | null {
  const expectedUser = process.env.ADMIN_USER;
  const expectedPassword = process.env.ADMIN_PASS;
  const header = request.headers.get("authorization") ?? "";

  if (!expectedUser || !expectedPassword || !header.startsWith("Basic ")) return null;

  let decoded: string;
  try {
    decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
  } catch {
    return null;
  }

  const separator = decoded.indexOf(":");
  if (separator < 1) return null;
  const user = decoded.slice(0, separator);
  const password = decoded.slice(separator + 1);

  if (!constantTimeEqual(user, expectedUser) || !constantTimeEqual(password, expectedPassword)) {
    return null;
  }

  const subjectDigest = createHash("sha256").update(expectedUser, "utf8").digest("hex");
  return {
    subject: `basic-auth:${subjectDigest}`,
    displayName: expectedUser,
  };
}
