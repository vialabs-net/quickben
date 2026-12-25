"use client";

import { useSWRConfig } from "swr";

import { useAction } from "./action";
import { paths, request, useSend } from "./api";
import { useOptions, useSupport, useText } from "./context";
import { firstName } from "./format";

import type { OpenStatus } from "../records";
import type { Board, Card } from "../schemas";

export type CaseRef = Pick<Card, "id" | "name" | "status" | "assignee">;

/** What support does with a case from the board and from its page. */
export function useCaseOperations() {
  const { notify, apiUrl } = useSupport();
  const { user, staff } = useOptions();
  const { t } = useText();
  const { mutate } = useSWRConfig();
  const send = useSend();
  const { run, isBusy } = useAction();

  /** Draw the change now; the answer of the API corrects it. */
  const draw = (id: string, change: Partial<Card>) =>
    mutate<Board>(
      paths.board,
      (board) =>
        board && {
          ...board,
          incidents: board.incidents.map((card) =>
            card.id === id ? { ...card, ...change } : card,
          ),
        },
      { revalidate: false },
    );

  const nameOf = (id: string | null) => staff.find((member) => member.id === id)?.name ?? null;

  const assign = async (card: CaseRef, assignee: string | null) => {
    const path = `${paths.incident(card.id)}/assignee`;
    const before = card.assignee?.id ?? null;
    const isDone = await run(async () => {
      const name = nameOf(assignee) ?? user.name;
      await draw(card.id, { assignee: assignee === null ? null : { id: assignee, name } });
      await send("PUT", path, { assignee });
      return true;
    });
    if (!isDone) return;
    const person = firstName(card.name) || t("case.anonymous");
    const messages = {
      none: t("notice.unassigned", { person }),
      own: t("notice.taken", { person }),
      other: t("notice.assigned", { person, name: nameOf(assignee) ?? "" }),
    };
    const kind = assignee === user.id ? "own" : "other";
    notify({
      text: messages[assignee === null ? "none" : kind],
      undo: () => void run(() => send("PUT", path, { assignee: before })),
    });
  };

  const move = async (card: CaseRef, status: OpenStatus) => {
    const path = `${paths.incident(card.id)}/status`;
    const isDone = await run(async () => {
      await draw(card.id, { status });
      await send("PUT", path, { status });
      return true;
    });
    if (!isDone) return;
    const before = card.status;
    notify({
      text: t("notice.moved", {
        person: firstName(card.name) || t("case.anonymous"),
        status: t(`status.${status}`),
      }),
      ...(before === "resolved"
        ? {}
        : { undo: () => void run(() => send("PUT", path, { status: before })) }),
    });
  };

  const read = <T>(path: string) => request<T>(apiUrl, "GET", path);
  return { assign, move, run, send, isBusy, read };
}
