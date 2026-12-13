import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { emailProblemFrom, verifyResendSignature } from "@/lib/email-problems";

const KEY = Buffer.from("a-test-signing-key-for-webhooks!");
const SECRET = `whsec_${KEY.toString("base64")}`;
const sign = (id: string, ts: string, body: string, key = KEY) => `v1,${createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest("base64")}`;

describe("Resend webhook signature", () => {
  const now = 1_800_000_000_000;
  const ts = String(now / 1000);
  const body = '{"type":"email.bounced"}';
  it("accepts a message signed with the secret, also among several signatures", () => {
    expect(verifyResendSignature({ secret: SECRET, id: "msg_1", timestamp: ts, signature: sign("msg_1", ts, body), body, now })).toBe(true);
    expect(verifyResendSignature({ secret: SECRET, id: "msg_1", timestamp: ts, signature: `v1,AAAA ${sign("msg_1", ts, body)}`, body, now })).toBe(true);
  });
  it("refuses a changed body, another key, a missing header, or an old message", () => {
    const sig = sign("msg_1", ts, body);
    expect(verifyResendSignature({ secret: SECRET, id: "msg_1", timestamp: ts, signature: sig, body: body + " ", now })).toBe(false);
    expect(verifyResendSignature({ secret: SECRET, id: "msg_1", timestamp: ts, signature: sign("msg_1", ts, body, Buffer.from("another-key")), body, now })).toBe(false);
    expect(verifyResendSignature({ secret: SECRET, id: null, timestamp: ts, signature: sig, body, now })).toBe(false);
    expect(verifyResendSignature({ secret: "", id: "msg_1", timestamp: ts, signature: sig, body, now })).toBe(false);
    expect(verifyResendSignature({ secret: SECRET, id: "msg_1", timestamp: ts, signature: sig, body, now: now + 6 * 60_000 })).toBe(false);
  });
});

describe("which webhook messages stop emails", () => {
  it("a permanent bounce and a complaint do, with the addresses lower-cased", () => {
    expect(emailProblemFrom({ type: "email.bounced", data: { to: ["Gone@Example.org"], bounce: { type: "Permanent" } } })).toEqual({ problem: "bounced", to: ["gone@example.org"] });
    expect(emailProblemFrom({ type: "email.complained", data: { to: ["a@example.org", "b@example.org"] } })).toEqual({ problem: "complained", to: ["a@example.org", "b@example.org"] });
  });
  it("a temporary bounce, a delivery, or a message without an address doesn't", () => {
    expect(emailProblemFrom({ type: "email.bounced", data: { to: ["full@example.org"], bounce: { type: "Transient" } } })).toBeNull();
    expect(emailProblemFrom({ type: "email.delivered", data: { to: ["ok@example.org"] } })).toBeNull();
    expect(emailProblemFrom({ type: "email.complained", data: {} })).toBeNull();
    expect(emailProblemFrom(null)).toBeNull();
  });
});
