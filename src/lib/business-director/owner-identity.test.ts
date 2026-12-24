import { afterEach, describe, expect, it } from "vitest";
import { getBusinessDirectorOwnerIdentity } from "./owner-identity";

const originalUser = process.env.ADMIN_USER;
const originalPass = process.env.ADMIN_PASS;
const originalApiSecret = process.env.ADMIN_API_SECRET;
function requestWithAuthorization(authorization: string) {
  return { headers: { get: (name: string) => name.toLowerCase() === "authorization" ? authorization : null } };
}
afterEach(() => {
  if (originalUser === undefined) delete process.env.ADMIN_USER; else process.env.ADMIN_USER = originalUser;
  if (originalPass === undefined) delete process.env.ADMIN_PASS; else process.env.ADMIN_PASS = originalPass;
  if (originalApiSecret === undefined) delete process.env.ADMIN_API_SECRET; else process.env.ADMIN_API_SECRET = originalApiSecret;
});
describe("Business Director owner identity", () => {
  it("accepts configured Basic Auth and returns a stable opaque subject", () => {
    process.env.ADMIN_USER = "site-owner"; process.env.ADMIN_PASS = "long-test-password";
    const auth = "Basic " + Buffer.from("site-owner:long-test-password").toString("base64");
    const first = getBusinessDirectorOwnerIdentity(requestWithAuthorization(auth));
    const second = getBusinessDirectorOwnerIdentity(requestWithAuthorization(auth));
    expect(first).not.toBeNull();
    expect(first?.subject).toMatch(/^basic-auth:[a-f0-9]{64}$/);
    expect(first?.subject).toBe(second?.subject);
    expect(first?.subject).not.toContain("site-owner");
    expect(first?.displayName).toBe("site-owner");
  });
  it("rejects a wrong password", () => {
    process.env.ADMIN_USER = "site-owner"; process.env.ADMIN_PASS = "long-test-password";
    const auth = "Basic " + Buffer.from("site-owner:wrong-password").toString("base64");
    expect(getBusinessDirectorOwnerIdentity(requestWithAuthorization(auth))).toBeNull();
  });
  it("does not treat the machine API secret as an owner identity", () => {
    process.env.ADMIN_USER = "site-owner"; process.env.ADMIN_PASS = "long-test-password"; process.env.ADMIN_API_SECRET = "machine-secret";
    expect(getBusinessDirectorOwnerIdentity(requestWithAuthorization("Bearer machine-secret"))).toBeNull();
  });
});