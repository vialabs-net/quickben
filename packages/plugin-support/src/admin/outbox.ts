"use client";

import { useEffect, useRef, useState } from "react";

import { ApiError } from "./api";

import type { GroupResult } from "../schemas";
import type { Written } from "./message";

/** Milliseconds to undo a message before it leaves. */
export const GRACE = 6500;

export interface OutgoingMessage extends Written {
  readonly requests?: readonly string[];
  readonly wroteAt?: string | null;
}

/** A message that is leaving, or already left. */
export interface Delivery {
  readonly message: OutgoingMessage;
  readonly ids: readonly string[];
  /** The ones it is leaving for now, when it is sent again to the ones that failed. */
  readonly sending?: readonly string[];
  readonly isSending?: boolean;
  readonly result?: GroupResult;
  /** Ask again with the same request, which never repeats a message. It is here after an answer. */
  readonly again?: () => void;
  /** The one that left before for the same case or group. */
  readonly before: Delivery | undefined;
}

/**
 * Whether nothing left. After an attempt without an answer only the plugin knows it, and then it
 * says the reason.
 */
const isRefused = (error: unknown, isFirst: boolean): boolean =>
  error instanceof ApiError &&
  error.status >= 400 &&
  error.status < 500 &&
  ![408, 429].includes(error.status) &&
  (isFirst || error.reason !== null);

type Deliveries = Readonly<Record<string, Delivery>>;

const changed = (current: Deliveries, key: string, delivery?: Delivery | null): Deliveries => {
  const others = Object.entries(current).filter(([other]) => other !== key);
  return Object.fromEntries(delivery ? [...others, [key, delivery]] : others);
};

/**
 * The messages on their way out, by case or group. They leave after {@link GRACE}, also when the
 * person goes to another screen of the console.
 */
export function useOutboxState(onError: (error: unknown, isLost: boolean) => void) {
  const [deliveries, setDeliveries] = useState<Deliveries>({});
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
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
  const drop = (key: string) => {
    put(key, null);
  };
  /** `work` sends it, with the id of the request. With `null` nothing is left to show. */
  const deliver = (
    key: string,
    next: Pick<Delivery, "ids" | "message" | "sending">,
    work: (request: string) => Promise<GroupResult | null>,
  ) => {
    const request = crypto.randomUUID();
    const before = deliveries[key]?.result && deliveries[key];
    const delivery = { ...next, before };
    put(key, delivery);
    const send = async (isFirst: boolean) => {
      const again = () => void send(false);
      put(key, { ...delivery, isSending: true });
      try {
        const result = await work(request);
        put(key, result && { ...delivery, result, again });
      } catch (error) {
        const isLost = !isRefused(error, isFirst);
        if (isLost) put(key, { ...delivery, again });
        else goBack(key);
        onError(error, isLost);
      }
    };
    timers.current.set(
      key,
      setTimeout(() => void send(true), GRACE),
    );
  };
  return { deliveries, deliver, undo, drop };
}

export type Outbox = ReturnType<typeof useOutboxState>;
