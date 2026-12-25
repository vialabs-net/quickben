"use client";

import { useSWRConfig } from "swr";

import { useAction } from "./action";
import { paths, request, useSend } from "./api";
import { useOptions, useSupport, useText } from "./context";
import { firstName } from "./format";

import type { OpenStatus } from "../records";
import type { Board, Card } from "../schemas";
import type { OutgoingMessage } from "./outbox";

export type CaseRef = Pick<Card, "id" | "name" | "status" | "assignee" | "wroteAt">;

const SENT = { batch: "", people: [] };

/** What support does with a case from the board and from its page. */
export function useCaseOperations() {
  const { notify, api, outbox } = useSupport();
  const { user, team } = useOptions();
  const { t } = useText();
  const { mutate } = useSWRConfig();
  const send = useSend();
  const { run, isBusy } = useAction();

  /** Do something without an answer. Whether it was done. */
  const act = async (work: () => Promise<unknown>) =>
    (await run(async () => {
      await work();
      return true;
    })) === true;

  type Field = "status" | "assignee" | "cause" | "severity" | "review";
  const put = (id: string, field: Field, value: string | null, wroteAt?: string | null) =>
    send("PUT", `${paths.incident(id)}/${field}`, { [field]: value, wroteAt });
  const set = (id: string, field: Field, value: string) => act(() => put(id, field, value));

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

  /** Whether the user can leave this case without anyone. */
  const mayRelease = ({ assignee }: Pick<Card, "assignee">) =>
    user.level === "lead" || assignee === null || assignee.id === user.id;

  const personOf = ({ name }: CaseRef) => firstName(name) || t("case.anonymous");
  const restore = ({ id, status, assignee, wroteAt }: CaseRef) =>
    void act(async () => {
      await put(id, "status", status, wroteAt);
      if (status !== "new") await put(id, "assignee", assignee?.id ?? null);
    });
  const change = async (
    card: CaseRef,
    [field, value]: readonly [Field, string | null],
    drawn: Partial<Card>,
    text: string,
  ) => {
    const isDone = await act(async () => {
      await draw(card.id, drawn);
      await put(card.id, field, value, card.wroteAt);
    });
    if (!isDone) return;
    const undo = () => {
      restore(card);
    };
    const canUndo = mayRelease(card) || (field === "status" && card.status !== "new");
    notify({ text, ...(canUndo ? { undo } : {}) });
  };

  const assign = (card: CaseRef, assignee: string | null) => {
    const name = team.find(({ id }) => id === assignee)?.name ?? user.name;
    const person = personOf(card);
    const own = assignee === user.id ? "notice.taken" : "notice.assigned";
    return change(
      card,
      ["assignee", assignee],
      { assignee: assignee === null ? null : { id: assignee, name } },
      t(assignee === null ? "notice.unassigned" : own, { person, name }),
    );
  };
  const move = (card: CaseRef, status: OpenStatus) =>
    change(
      card,
      ["status", status],
      { status },
      t("notice.moved", { person: personOf(card), status: t(`status.${status}`) }),
    );

  /** Send a message when there is no time left to undo it, and then do `after`. */
  const deliver = (id: string, message: OutgoingMessage, after?: () => Promise<unknown>) => {
    outbox.deliver(id, { ids: [id], message }, async (requestKey) => {
      const path = `${paths.incident(id)}/replies`;
      const { state } = await send<{ state: string }>("POST", path, { ...message, requestKey });
      if (state === "sent") {
        // It left: an error in the next step does not bring the text back.
        if (after) await act(after);
        return SENT;
      }
      notify({ text: t(state === "failed" ? "notice.notSent" : "notice.unknown"), tone: "bad" });
      return null;
    });
  };
  const test = async (incident: string, message: OutgoingMessage) => {
    const result = await run(() =>
      send<{ to: string; error: string | null }>("POST", "/support/replies/test", {
        ...message,
        incident,
      }),
    );
    if (!result) return;
    if (result.error === null) notify({ text: t("notice.tested", { address: result.to }) });
    else notify({ text: t("notice.testFailed", { error: result.error }), tone: "bad" });
  };

  const read = <T>(path: string) => request<T>(api, "GET", path);
  return { assign, move, mayRelease, set, deliver, test, act, run, send, isBusy, read };
}
