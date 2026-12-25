"use client";

import { statuses } from "../records";

import { paths } from "./api";
import { useOptions, useText } from "./context";
import { moment } from "./format";
import { StatusIcon } from "./icons";
import { Menu, MenuItem } from "./menu";
import { useCaseOperations } from "./operations";
import { Avatar } from "./parts";

import type { Status } from "../records";
import type { IncidentDetail } from "../schemas";
import type { CaseRef } from "./operations";

type Closes = Readonly<{ card: CaseRef; close: () => void }>;

/** The states a case can go to. */
export function StatusItems({
  card,
  close,
  onMove,
}: Closes & Readonly<{ onMove: (status: Status) => void }>) {
  const { t } = useText();
  return statuses.map((status) => (
    <MenuItem
      key={status}
      icon={<StatusIcon status={status} size={15} />}
      checked={status === card.status}
      onSelect={() => {
        close();
        if (status !== card.status) onMove(status);
      }}
    >
      {t(status === "resolved" ? "action.resolveMore" : `status.${status}`)}
    </MenuItem>
  ));
}

/** Who can have a case: the user first. */
export function AssigneeItems({ card, close }: Closes) {
  const { t } = useText();
  const { staff, user } = useOptions();
  const { assign } = useCaseOperations();
  const isMe = (id: string) => id === user.id;
  const people = [
    ...staff
      .toSorted((a, b) => Number(isMe(b.id)) - Number(isMe(a.id)))
      .map(({ id, name }) => ({ id, name, label: isMe(id) ? t("action.take") : name })),
    { id: null, name: null, label: t("assignee.none") },
  ];
  return people.map(({ id, name, label }) => {
    const isCurrent = id === (card.assignee?.id ?? null);
    return (
      <MenuItem
        key={id}
        icon={<Avatar name={name} small />}
        checked={isCurrent}
        onSelect={() => {
          close();
          if (!isCurrent) void assign(card, id);
        }}
      >
        {isCurrent && name !== null ? name : label}
      </MenuItem>
    );
  });
}

/** When to look at a case again, if nobody answers. */
export function ReviewMenu({
  incident: { id, reviews, deadlines },
}: Readonly<{ incident: Pick<IncidentDetail, "id" | "reviews" | "deadlines"> }>) {
  const { i18n, t } = useText();
  const { act, send } = useCaseOperations();
  const end = deadlines.find(({ kind, metAt }) => kind === "solution" && !metAt)?.dueAt;
  return (
    <Menu label={t("review.change")} className="qbs-link" button={t("action.change")}>
      {(close) =>
        reviews.map(({ review, at }) => (
          <MenuItem
            key={review}
            note={end && at > end ? t("review.late") : moment(i18n, at, new Date())}
            onSelect={() => {
              close();
              void act(() => send("PUT", `${paths.incident(id)}/review`, { review }));
            }}
          >
            {t(`review.${review}`)}
          </MenuItem>
        ))
      }
    </Menu>
  );
}
