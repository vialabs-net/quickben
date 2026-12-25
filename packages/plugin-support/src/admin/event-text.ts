import { reviews } from "../deadlines";
import { deadlineKinds, resolvers, severities, statuses } from "../records";

import { supportMessages } from "./messages";

import type { SupportOptionsData, IncidentEvent } from "../schemas";
import type { SupportMessageKey } from "./messages";
import type { AdminI18n } from "@quickben/admin/i18n";

type Names = Pick<SupportOptionsData, "processes" | "data">;

export function eventText(
  i18n: AdminI18n,
  { processes, data: definitions }: Names,
  process: string,
  { type, data, actorName }: Pick<IncidentEvent, "type" | "data" | "actorName">,
): string {
  const { t } = i18n.scope(supportMessages);
  const text = (name: string): string => {
    const value = data[name];
    return typeof value === "string" ? value : "";
  };
  const known = <T extends string>(values: readonly [T, ...T[]], name: string): T =>
    values.find((candidate) => candidate === data[name]) ?? values[0];
  const because = (key: SupportMessageKey, bare: SupportMessageKey, reason: string) =>
    reason ? t(key, { reason }) : t(bare);
  const stepName = () => {
    const steps = processes.find(({ id }) => id === process)?.steps ?? [];
    return i18n.text(steps.find(({ id }) => id === data.step)?.label) || text("step");
  };
  const datumName = () => {
    const label = definitions.find(({ key }) => key === data.key)?.label;
    return i18n.text(label) || text("key");
  };
  const cause = text("cause");
  const texts: Partial<Record<IncidentEvent["type"], () => string>> = {
    opened: () => because("event.openedBecause", "event.opened", text("reason")),
    reopened: () => because("event.reopenedBecause", "event.reopened", text("reason")),
    detected: () => t("event.detected", { cause }),
    step: () => t("event.step", { step: stepName() }),
    past: () => text("text"),
    status: () => t("event.status", { status: t(`status.${known(statuses, "status")}`) }),
    assigned: () => {
      if (data.id === null) return t("event.unassigned");
      const name = text("name");
      return name === actorName ? t("event.taken") : t("event.assigned", { name });
    },
    severity: () =>
      t("event.severity", { severity: t(`severity.${known(severities, "severity")}`) }),
    review: () => t("event.review", { when: i18n.lower(t(`review.${known(reviews, "review")}`)) }),
    cause: () => {
      if (text("from")) return t("event.merged", { from: text("from"), cause });
      return data.changed === false ? t("event.confirmed") : t("event.cause", { cause });
    },
    datum: () =>
      t(data.cleared === true ? "event.datumCleared" : "event.datum", { name: datumName() }),
    contact: () => t("event.contact"),
    handoff: () =>
      data.resolver === "support"
        ? t("event.handedBack")
        : t("event.handoff", {
            name: text("name") || t(`resolver.${known(resolvers, "resolver")}`),
          }),
    deadline_missed: () => t(`event.missed.${known(deadlineKinds, "kind")}`),
    resolved: () => {
      if (data.type === "done") return t("event.doneAlone");
      if (data.type === "duplicate") return t("event.duplicate", { number: String(data.number) });
      return because("event.resolvedBecause", "event.resolved", text("text"));
    },
    erased: () => t("event.erased"),
  };
  return texts[type]?.() ?? "";
}
