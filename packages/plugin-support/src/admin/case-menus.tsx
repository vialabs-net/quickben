"use client";

import { Menu, MenuItem } from "@quickben/plugin-templates/email/editor";

import { statuses } from "../records";

import { useIsLead, useOptions, useText } from "./context";
import { moment } from "./format";
import { StatusIcon } from "./icons";
import { useCaseOperations } from "./operations";
import { Avatar } from "./parts";

import type { Status } from "../records";
import type { IncidentDetail } from "../schemas";
import type { CaseRef } from "./operations";

export function StatusItems({
  card,
  onMove,
}: Readonly<{ card: CaseRef; onMove: (status: Status) => void }>) {
  const { t } = useText();
  const { mayRelease } = useCaseOperations();
  const offered = statuses.filter(
    (status) => status !== "new" || status === card.status || mayRelease(card),
  );
  return offered.map((status) => (
    <MenuItem
      key={status}
      icon={<StatusIcon status={status} size={15} />}
      checked={status === card.status}
      onSelect={() => {
        if (status !== card.status) onMove(status);
      }}
    >
      {t(status === "resolved" ? "action.resolveMore" : `status.${status}`)}
    </MenuItem>
  ));
}

export function AssigneeItems({ card }: Readonly<{ card: CaseRef }>) {
  const { t } = useText();
  const { team, user } = useOptions();
  const { assign, mayRelease } = useCaseOperations();
  const isLead = useIsLead();
  const isMe = (id: string) => id === user.id;
  const people = [
    ...team
      .filter(({ id }) => isLead || isMe(id) || id === card.assignee?.id)
      .toSorted((a, b) => Number(isMe(b.id)) - Number(isMe(a.id)))
      .map(({ id, name }) => ({ id, name, label: isMe(id) ? t("action.take") : name })),
    ...(mayRelease(card) ? [{ id: null, name: null, label: t("assignee.none") }] : []),
  ];
  return people.map(({ id, name, label }) => {
    const isCurrent = id === (card.assignee?.id ?? null);
    return (
      <MenuItem
        key={id}
        icon={<Avatar name={name} small />}
        checked={isCurrent}
        onSelect={() => {
          if (!isCurrent) void assign(card, id);
        }}
      >
        {isCurrent && name !== null ? name : label}
      </MenuItem>
    );
  });
}

export function ReviewMenu({
  incident: { id, reviews, deadlines },
}: Readonly<{ incident: Pick<IncidentDetail, "id" | "reviews" | "deadlines"> }>) {
  const { i18n, t } = useText();
  const { set } = useCaseOperations();
  const end = deadlines.find(({ kind, metAt }) => kind === "solution" && !metAt)?.dueAt;
  return (
    <Menu label={t("review.change")} className="qbs-link" button={t("action.change")}>
      {reviews.map(({ review, at }) => (
        <MenuItem
          key={review}
          note={end && at > end ? t("review.late") : moment(i18n, at, new Date())}
          onSelect={() => void set(id, "review", review)}
        >
          {t(`review.${review}`)}
        </MenuItem>
      ))}
    </Menu>
  );
}
