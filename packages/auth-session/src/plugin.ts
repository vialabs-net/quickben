import { ConfigError, definePlugin, getQuickben } from "@quickben/core";

import {
  challengeAttemptsCollection,
  challengesCollection,
  sessionsCollection,
  totpStepsCollection,
} from "./collections";
import { PLUGIN_NAME, registerSettings, resolveSettings } from "./options";
import { getSession } from "./sessions";

import type { SessionPluginOptions } from "./options";
import type { AuthAdapter, Plugin, Quickben } from "@quickben/core";

const instance = Symbol("quickben.auth-session.instance");

/** The plugin returned by {@link sessionPlugin}. Pass it to {@link sessionAuth}. */
export type SessionPlugin = Plugin<
  | typeof sessionsCollection
  | typeof challengesCollection
  | typeof challengeAttemptsCollection
  | typeof totpStepsCollection
> & {
  readonly [instance]: { readonly qb: () => Quickben | undefined; readonly cookieName: string };
};

/**
 * Adds the `auth_sessions`, `auth_challenges`, `auth_challenge_attempts` and `auth_totp_steps`
 * collections. Only trusted
 * server code reads or writes them.
 *
 * ```ts
 * const sessions = sessionPlugin({ idleTimeoutSeconds: 900 });
 * export default defineConfig({ plugins: [sessions], auth: sessionAuth({ plugin: sessions }) });
 * ```
 */
export function sessionPlugin(options: SessionPluginOptions = {}): SessionPlugin {
  const settings = resolveSettings(options);
  let current: Quickben | undefined;
  const plugin = definePlugin({
    name: PLUGIN_NAME,
    collections: [
      sessionsCollection,
      challengesCollection,
      challengeAttemptsCollection,
      totpStepsCollection,
    ],
    onInit: (qb) => {
      if (current && current.config !== qb.config) {
        throw new ConfigError("sessionPlugin: create a separate plugin for each Quickben config");
      }
      registerSettings(qb, settings);
      current = qb;
    },
  });
  return Object.assign(plugin, {
    [instance]: { qb: () => current, cookieName: settings.cookieName },
  });
}

/** Options of {@link sessionAuth}. */
export interface SessionAuthOptions {
  /** The plugin from {@link sessionPlugin}, listed in the same config. */
  plugin: SessionPlugin;
}

/**
 * An `AuthAdapter` that reads the session cookie. It returns the user snapshot of a live
 * session, `null` for a missing, unknown, expired or revoked one, and extends the idle expiry.
 * Challenge ids are never accepted.
 */
export function sessionAuth(options: SessionAuthOptions): AuthAdapter {
  const link = options.plugin[instance];
  return {
    securitySchemes: {
      session: {
        type: "apiKey",
        in: "cookie",
        name: link.cookieName,
        description: "Session cookie.",
      },
    },
    async getUser(req, config) {
      if (config && link.qb()?.config !== config) await getQuickben(config);
      const qb = link.qb();
      if (!qb || (config && qb.config !== config)) {
        throw new ConfigError(
          "sessionAuth: the session plugin is not initialized. List it in the config's plugins.",
        );
      }
      const session = await getSession(qb, req);
      return session?.user ?? null;
    },
  };
}
