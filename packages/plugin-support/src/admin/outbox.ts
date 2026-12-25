"use client";

import { useEffect, useRef, useState } from "react";

import { ApiError } from "./api";

import type { MessageDocument } from "../document";
import type { GroupResult } from "../schemas";

/** Milliseconds to undo a message before it leaves. */
export const GRACE = 6500;

/** A message ready to send. */
export interface OutgoingMessage {
  readonly channel: string;
  readonly subject?: string;
  readonly body: MessageDocument;
  readonly requests?: readonly string[];
  readonly reply?: string;
}

/** A message that is leaving, or already left. */
export interface Delivery {
  readonly message: OutgoingMessage;
  /** The cases it is for. */
  readonly ids: readonly string[];
  /** The ones it is leaving for now, when it is sent again to the ones that failed. */
  readonly sending?: readonly string[];
  /** It cannot be undone any more. */
  readonly isSending?: boolean;
  readonly result?: GroupResult;
  /** The one that left before for the same case or group. */
  readonly before: Delivery | undefined;
}

type Deliveries = Readonly<Record<string, Delivery>>;

const changed = (current: Deliveries, key: string, delivery?: Delivery | null): Deliveries => {
  const others = Object.entries(current).filter(([other]) => other !== key);
  return Object.fromEntries(delivery ? [...others, [key, delivery]] : others);
};

/**
 * The messages on their way out, by case or group. They leave after {@link GRACE}, also when the
 * person goes to another screen of the console.
 */
export function useOutboxState(onError: (error: unknown) => void) {
  const [deliveries, setDeliveries] = useState<Deliveries>({});
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  // Kept until the server answers: sending again after a lost answer does not repeat the message.
  const requests = useRef(new Map<string, string>());
  const isLeaving = Object.values(deliveries).some(({ result }) => !result);
  useEffect(() => {
    if (!isLeaving) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    globalThis.addEventListener("beforeunload", warn);
    return () => {
      globalThis.removeEventListener("beforeunload", warn);
    };
  }, [isLeaving]);

  const put = (key: string, delivery: Delivery | null) => {
    setDeliveries((current) => changed(current, key, delivery));
  };
  const goBack = (key: string) => {
    setDeliveries((current) => changed(current, key, current[key]?.before));
  };
  const undo = (key: string) => {
    clearTimeout(timers.current.get(key));
    goBack(key);
  };
  /** Forget one that left. */
  const drop = (key: string) => {
    put(key, null);
  };
  /** `work` sends it, with the id of the request. With `null` nothing is left to show. */
  const deliver = (
    key: string,
    next: Pick<Delivery, "ids" | "message" | "sending">,
    work: (request: string) => Promise<GroupResult | null>,
  ) => {
    const request = requests.current.get(key) ?? crypto.randomUUID();
    requests.current.set(key, request);
    const before = deliveries[key]?.result && deliveries[key];
    const delivery = { ...next, before };
    put(key, delivery);
    const send = async () => {
      put(key, { ...delivery, isSending: true });
      try {
        const result = await work(request);
        requests.current.delete(key);
        put(key, result && { ...delivery, result });
      } catch (error) {
        if (error instanceof ApiError && error.status > 0) requests.current.delete(key);
        goBack(key);
        onError(error);
      }
    };
    timers.current.set(
      key,
      setTimeout(() => void send(), GRACE),
    );
  };
  return { deliveries, deliver, undo, drop };
}

export type Outbox = ReturnType<typeof useOutboxState>;
