/** The screens over the real API, with everything in memory. */
import { AdminI18nProvider } from "@quickben/admin/i18n";
import { memoryEmail, memoryStorage } from "@quickben/core";
import { handleEndpointRequest } from "@quickben/core/http";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { vi } from "vitest";

import { defaultVariables, runSupport } from "../src";
import { SupportConsole } from "../src/admin/console";
import { GRACE } from "../src/admin/outbox";

import { ago, ana, hour, setup } from "./setup";

import type { IncidentRecord } from "../src";
import type { Send } from "../src/admin/api";
import type { SetupOptions, Shop } from "./setup";
import type { EmailAdapter } from "@quickben/core";
import type { Editor } from "@tiptap/core";

export type App = Awaited<ReturnType<typeof setup>>;

export interface OpenOptions extends SetupOptions {
  readonly path?: string;
  readonly locale?: "en" | "es";
  readonly fill?: (shop: Shop) => void;
  /** What happened before the page is open. */
  readonly before?: (app: App) => Promise<unknown>;
  readonly send?: Send;
}

/** Ada and Grace could not pay, Linus did not finish. */
export function threePeople(shop: Shop) {
  shop.person("ada", { name: "Ada Lovelace" });
  shop.person("grace", { name: "Grace Hopper", platform: "web", city: "Shelbyville" });
  shop.person("linus", { name: "Linus Torvalds", phone: "555-0199" });
  shop.order("ada", "rejected", ago(2 * hour));
  shop.order("grace", "rejected", ago(hour));
  shop.order("linus", "paying", ago(3 * hour));
}

export async function openConsole({
  path = "",
  locale = "en",
  fill = threePeople,
  before,
  send,
  support,
  ...options
}: OpenOptions = {}) {
  const order = { label: "Order", value: ({ related }: IncidentRecord) => related?.id };
  const variables = { ...defaultVariables, order };
  const app = await setup({
    storage: memoryStorage(),
    support: { variables, ...support },
    ...options,
  });
  fill(app.shop);
  await runSupport(app.qb);
  await before?.(app);
  const network = { isDown: false, calls: [] as string[] };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    network.calls.push(`${init.method ?? "GET"} ${url}`);
    if (network.isDown) throw new TypeError("Failed to fetch");
    const request = new Request(`http://localhost${url}`, init);
    const response = await handleEndpointRequest(app.config, request, { user: ana });
    return response ?? new Response(null, { status: 404 });
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
  const go = (to: string) => {
    globalThis.history.pushState(null, "", `/support${to}`);
  };
  go(path);
  render(
    <AdminI18nProvider value={{ locale, timeZone: "America/New_York", overrides: {} }}>
      <SupportConsole apiUrl="/api" basePath="/support" {...(send ? { send } : {})} />
    </AdminI18nProvider>,
  );
  return { ...app, network, go };
}

/** An email service that refuses some addresses. */
export function refusing(...addresses: string[]) {
  const outbox = memoryEmail({ from: "Acme <support@example.com>" });
  const refused = new Set(addresses);
  const email: EmailAdapter = {
    name: "refusing",
    send: (message) => {
      const to = JSON.stringify(message.to);
      return [...refused].some((address) => to.includes(address))
        ? Promise.resolve({
            status: "failed",
            provider: "refusing",
            retryable: false,
            detail: "The mailbox does not exist",
          })
        : outbox.send(message);
    },
  };
  return { email, outbox, refused };
}

/** The editor of the message, once it is loaded. */
export async function editorOf(): Promise<Editor> {
  const box = await screen.findByRole("textbox", { name: "Message" });
  return (box as HTMLElement & { editor: Editor }).editor;
}

/** Let the messages on their way out leave. */
export const leave = () => act(() => vi.advanceTimersByTimeAsync(GRACE));

type Name = string | RegExp;

/** Press the first one: some buttons are twice, one of them only for phones. */
export const click = (role: string, name: Name, inside: HTMLElement = document.body) => {
  const [element] = within(inside).getAllByRole(role, { name });
  if (element) fireEvent.click(element);
};

export const press = async (role: string, name: Name, inside: HTMLElement = document.body) => {
  await within(inside).findAllByRole(role, { name });
  click(role, name, inside);
};

/** Open a menu and choose an option of it. */
export async function choose(button: Name, option: Name, role = "menuitemradio") {
  await press("button", button);
  await press(role, option);
}

export const type = (label: Name, value: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};

export const seen = (text: Name) => screen.findByText(text);
export const gone = (text: Name) =>
  waitFor(() => {
    if (screen.queryByText(text)) throw new Error(`Still there: ${String(text)}`);
  });
