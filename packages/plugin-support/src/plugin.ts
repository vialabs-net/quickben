import { definePlugin } from "@quickben/core";

import { actions, causes, events, incidents, permissions } from "./collections";
import { supportEndpoints } from "./endpoints";
import { registerState, resolveOptions } from "./options";

import type { SupportOptions } from "./options";
import type { Plugin } from "@quickben/core";

/** The plugin returned by {@link support}. */
export type SupportPlugin = Plugin<
  typeof causes | typeof incidents | typeof events | typeof actions | typeof permissions
>;

/**
 * Support for the people of your app. Detectors find who is stuck and open incidents, staff
 * works on them in boards, and the catalog of causes says what happens and how often.
 *
 * ```ts
 * support({
 *   brand: { name: "Acme" },
 *   staff: () => listSupportStaff(),
 *   processes: [orders],
 * });
 * ```
 *
 * Call `runSupport(qb)` every few minutes from a scheduled job.
 */
export function support(options: SupportOptions): SupportPlugin {
  const state = resolveOptions(options);
  return definePlugin({
    name: "support",
    collections: [causes, incidents, events, actions, permissions],
    endpoints: supportEndpoints(state),
    onInit: (qb) => {
      registerState(qb.config, state);
    },
  });
}
