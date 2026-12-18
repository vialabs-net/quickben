import { ConfigError, pluginState } from "@quickben/core";

import type { CookieOptions } from "./cookie";
import type { Quickben, RequestContext } from "@quickben/core";

/** Slugs of the collections the plugin adds. */
export const SESSIONS = "auth_sessions";
export const CHALLENGES = "auth_challenges";
export const CHALLENGE_ATTEMPTS = "auth_challenge_attempts";
export const TOTP_STEPS = "auth_totp_steps";

export const PLUGIN_NAME = "auth-session";

/** Trusted server code: no user, access rules skipped. */
export const system: RequestContext = { user: null, overrideAccess: true };

/** Options of `sessionPlugin()`. */
export interface SessionPluginOptions {
  /** Seconds without a request before a session ends. Default 900 (15 minutes). */
  idleTimeoutSeconds?: number;
  /** Seconds after sign-in when a session ends, used or not. Default 43 200 (12 hours). */
  absoluteTimeoutSeconds?: number;
  /**
   * Minimum seconds between two writes that extend the idle expiry. Must be less than
   * `idleTimeoutSeconds`. Default 60, or half of `idleTimeoutSeconds` when that is shorter.
   */
  touchIntervalSeconds?: number;
  /** Cookie names and attributes. */
  cookie?: CookieOptions;
  /** Clock. Default `() => new Date()`. */
  now?: () => Date;
}

/** Options after defaults. */
export interface SessionSettings {
  readonly idleMs: number;
  readonly absoluteMs: number;
  readonly touchMs: number;
  readonly cookie: CookieOptions;
  readonly cookieName: string;
  readonly challengeCookieName: string;
  readonly now: () => Date;
}

const COOKIE_NAME = /^[\w!#$%&'*+.^`|~-]+$/;

function seconds(name: string, value: number | undefined, fallback: number): number {
  const result = value ?? fallback;
  if (!Number.isFinite(result) || result <= 0) {
    throw new ConfigError(`sessionPlugin: ${name} must be a positive number of seconds`);
  }
  return result * 1000;
}

function cookieName(value: string | undefined, fallback: string): string {
  const name = value ?? fallback;
  if (!COOKIE_NAME.test(name))
    throw new ConfigError(`sessionPlugin: invalid cookie name "${name}"`);
  return name;
}

/** Apply defaults and check the options. */
export function resolveSettings(options: SessionPluginOptions = {}): SessionSettings {
  const idleMs = seconds("idleTimeoutSeconds", options.idleTimeoutSeconds, 900);
  const absoluteMs = seconds("absoluteTimeoutSeconds", options.absoluteTimeoutSeconds, 43_200);
  if (idleMs > absoluteMs) {
    throw new ConfigError("sessionPlugin: idleTimeoutSeconds cannot exceed absoluteTimeoutSeconds");
  }
  const touchMs = seconds(
    "touchIntervalSeconds",
    options.touchIntervalSeconds,
    Math.min(60, idleMs / 2000),
  );
  if (touchMs >= idleMs) {
    throw new ConfigError(
      "sessionPlugin: touchIntervalSeconds must be less than idleTimeoutSeconds",
    );
  }
  const cookie = options.cookie ?? {};
  const name = cookieName(cookie.name, "qb_session");
  const challengeName = cookieName(cookie.challengeName, "qb_challenge");
  if (name === challengeName) {
    throw new ConfigError("sessionPlugin: the session and challenge cookies need different names");
  }
  return {
    idleMs,
    absoluteMs,
    touchMs,
    cookie,
    cookieName: name,
    challengeCookieName: challengeName,
    now: options.now ?? (() => new Date()),
  };
}

const state = pluginState<SessionSettings>("@quickben/auth-session");

export function registerSettings(qb: Quickben, settings: SessionSettings): void {
  state.set(qb.config, settings);
}

/** The settings of `qb`'s config. Throws `ConfigError` when the plugin is missing. */
export function getSettings(qb: Quickben): SessionSettings {
  const settings = state.get(qb.config);
  if (!settings) {
    throw new ConfigError(
      "@quickben/auth-session: add sessionPlugin() to the config's plugins before using sessions",
    );
  }
  return settings;
}
