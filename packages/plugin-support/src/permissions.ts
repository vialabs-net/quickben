import { PERMISSIONS } from "./collections";
import { SupportError } from "./errors";
import { invalid, processOf } from "./incidents";
import { stateOf } from "./options";
import { all, atomic, first, system } from "./store";

import type { PermissionMode, PermissionRecord } from "./records";
import type { Quickben, QuickbenUser } from "@quickben/core";

/** What needs a person when no permission says otherwise: staff approves each action. */
const DEFAULT_MODE: PermissionMode = "approval";

const keyOf = (process: string, action: string) => `${process}|${action}`;

/**
 * What an automated agent may do on its own. `automatic`: without asking. `approval`: a person
 * approves it. `person`: only a person does it. It does not limit staff.
 */
export async function permissionMode(
  qb: Quickben,
  process: string,
  action: string,
): Promise<PermissionMode> {
  const rule = stateOf(qb).actions[action];
  if (!rule || rule.personOnly) return "person";
  const row = await first<PermissionRecord>(qb, PERMISSIONS, {
    key: { eq: keyOf(process, action) },
  });
  return row?.mode ?? DEFAULT_MODE;
}

export async function listPermissions(qb: Quickben) {
  const { processes, actions } = stateOf(qb);
  const rows = await all<PermissionRecord>(qb, PERMISSIONS);
  const modes = new Map(rows.map(({ key, mode }) => [key, mode]));
  return [...processes.values()].map(({ id, label }) => ({
    process: id,
    label,
    actions: Object.entries(actions).map(([action, rule]) => ({
      action,
      label: rule.label,
      personOnly: rule.personOnly,
      mode: rule.personOnly ? "person" : (modes.get(keyOf(id, action)) ?? DEFAULT_MODE),
    })),
  }));
}

export async function setPermission(
  qb: Quickben,
  process: string,
  action: string,
  mode: PermissionMode,
  user: QuickbenUser,
): Promise<void> {
  processOf(qb, process);
  const rule = stateOf(qb).actions[action];
  if (!rule) throw invalid("action", `No action "${action}"`);
  if (rule.personOnly) throw new SupportError("person_only", "Only a person can do this");
  const key = keyOf(process, action);
  await atomic(qb, async (tx) => {
    const row = await first<PermissionRecord>(tx, PERMISSIONS, { key: { eq: key } });
    const fields = { mode, updatedBy: user.id };
    if (row) await tx.update(PERMISSIONS, row.id, fields, system);
    else await tx.create(PERMISSIONS, { key, process, action, ...fields }, system);
  });
}
