import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { newSession, type Session } from "./api.ts";

/**
 * Access control for the public site (CASHSIGHT_PUBLIC=1). Nothing here touches the forecasting code, and nothing
 * is written to disk: each visitor gets their own Session in memory, which is dropped after a period without use.
 */

export type Clock = () => number;

/** One in-memory Session per logged-in visitor, keyed by a random cookie token. */
export class SessionStore {
  private visitors = new Map<string, { session: Session; lastSeen: number }>();
  private readonly idleMs: number;
  private readonly maxVisitors: number;
  private readonly now: Clock;
  constructor(idleMs = 30 * 60_000, maxVisitors = 25, now: Clock = Date.now) {
    this.idleMs = idleMs;
    this.maxVisitors = maxVisitors;
    this.now = now;
  }

  /** A fresh visitor with an empty shop, or null when the site is full. */
  create(): { token: string; session: Session } | null {
    this.sweep();
    if (this.visitors.size >= this.maxVisitors) return null;
    const token = randomBytes(32).toString("base64url");
    const session = newSession();
    this.visitors.set(token, { session, lastSeen: this.now() });
    return { token, session };
  }

  /** The visitor's Session, or null when the token is unknown or idle too long. Using it keeps it alive. */
  get(token: string | undefined): Session | null {
    if (!token) return null;
    const v = this.visitors.get(token);
    if (!v) return null;
    if (this.now() - v.lastSeen > this.idleMs) {
      this.visitors.delete(token);
      return null;
    }
    v.lastSeen = this.now();
    return v.session;
  }

  destroy(token: string | undefined) {
    if (token) this.visitors.delete(token);
  }

  sweep() {
    for (const [token, v] of this.visitors) if (this.now() - v.lastSeen > this.idleMs) this.visitors.delete(token);
  }

  get size() {
    return this.visitors.size;
  }
}

/** Compares the typed password with the configured one without leaking where they differ. */
export function passwordMatches(typed: string, expected: string): boolean {
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(typed), digest(expected));
}

/**
 * Failed logins are counted across the whole site, not per address: behind a proxy the visitor's address can be
 * spoofed, so a per-address limit would not hold. After `limit` failures, logins are refused until `windowMs` passes.
 */
export class LoginLimiter {
  private failures: number[] = [];
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly now: Clock;
  constructor(limit = 10, windowMs = 10 * 60_000, now: Clock = Date.now) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.now = now;
  }

  blocked(): boolean {
    this.failures = this.failures.filter((t) => this.now() - t < this.windowMs);
    return this.failures.length >= this.limit;
  }

  fail() {
    this.failures.push(this.now());
  }
}

export const SESSION_COOKIE = "cs_sid";

export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

export function sessionCookie(token: string, secure: boolean, maxAgeSeconds: number): string {
  return `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSeconds}${secure ? "; Secure" : ""}`;
}

export const clearedCookie = (secure: boolean) => sessionCookie("", secure, 0);
