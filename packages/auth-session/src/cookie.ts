/** Attributes of the session and challenge cookies. Both are always `HttpOnly`. */
export interface CookieOptions {
  /** Name of the session cookie. Default `qb_session`. */
  name?: string;
  /** Name of the challenge cookie. Default `qb_challenge`. */
  challengeName?: string;
  /** Default `/`. */
  path?: string;
  /** Share the cookie with subdomains, e.g. `example.com`. Default: host only. */
  domain?: string;
  /** Default `lax`. */
  sameSite?: "lax" | "strict";
  /** Default: `true` when `NODE_ENV` is `production`. */
  secure?: boolean;
}

/** Read one cookie from a request. `undefined` when it is missing or empty. */
export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1 || part.slice(0, index).trim() !== name) continue;
    const value = part.slice(index + 1).trim();
    return value === "" ? undefined : value;
  }
  return undefined;
}

function isProduction(): boolean {
  return typeof process !== "undefined" && process.env.NODE_ENV === "production";
}

/** A `Set-Cookie` value. `maxAge: 0` deletes the cookie. */
export function serializeCookie(
  name: string,
  value: string,
  options: CookieOptions,
  maxAge: number,
): string {
  const parts = [
    `${name}=${value}`,
    `Path=${options.path ?? "/"}`,
    `Max-Age=${String(Math.max(0, Math.floor(maxAge)))}`,
    "HttpOnly",
    `SameSite=${options.sameSite === "strict" ? "Strict" : "Lax"}`,
  ];
  if (options.domain) parts.push(`Domain=${options.domain}`);
  if (options.secure ?? isProduction()) parts.push("Secure");
  return parts.join("; ");
}
