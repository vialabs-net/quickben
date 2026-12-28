/** A small shop: people place orders, pay them and get them. */
import { createQuickben, defineConfig, memoryEmail, memoryStorage } from "@quickben/core";
import { memoryAdapter } from "@quickben/db-memory";
import { files, getFiles } from "@quickben/plugin-files";

import {
  days,
  defaultVariables,
  defineChannel,
  defineProcess,
  emailChannel,
  minutes,
  runSupport,
  support,
  watch,
} from "../src";

import { onlyIncident } from "./read";

import type { StaffActor, SubjectWithFacts, SupportOptions } from "../src";
import type { DatabaseAdapter, EmailAdapter, MemoryEmail, QuickbenUser } from "@quickben/core";

export interface Order {
  readonly id: string;
  user: string;
  status: "paying" | "rejected" | "paid" | "shipped";
  readonly at: Date;
}

export interface Shopper {
  readonly id: string;
  readonly name: string | null;
  readonly email: string | null;
  readonly phone: string | null;
  readonly platform?: string;
  readonly city?: string;
  /** Who has this account now, when it is another person. */
  readonly owner?: string;
}

/** The data of the app. Tests change it and run support again. */
export class Shop {
  readonly orders: Order[] = [];
  readonly people = new Map<string, Shopper>();
  readonly texts: { to: string; text: string }[] = [];

  person(id: string, fields: Partial<Shopper> = {}): Shopper {
    const person = {
      id,
      name: `Person ${id}`,
      email: `${id}@example.com`,
      phone: null,
      platform: "ios",
      city: "Springfield",
      ...fields,
    };
    this.people.set(id, person);
    return person;
  }

  order(user: string, status: Order["status"], at = new Date()): Order {
    if (!this.people.has(user)) this.person(user);
    const order = { id: `o${String(this.orders.length + 1)}`, user, status, at };
    this.orders.push(order);
    return order;
  }

  who(ids: readonly string[]): Map<string, SubjectWithFacts> {
    return new Map(
      ids.flatMap((id) => {
        const person = this.people.get(id);
        if (!person) return [];
        const { name, email, phone, platform, city, owner = id } = person;
        const subject = { key: `user:${id}`, person: owner, origin: "app", name, email, phone };
        return [[id, { subject, facts: { platform, city } }] as const];
      }),
    );
  }
}

/** Leads support. */
export const ana: QuickbenUser = { id: "ana", email: "ana@shop.example" };
export const outsider: QuickbenUser = { id: "bob", email: "bob@shop.example" };
/** Works on the cases, and nothing else. */
export const leo: QuickbenUser = { id: "leo" };
export const actor: StaffActor = { kind: "staff", id: "ana", name: "Ana", level: "lead" };
export const second: StaffActor = { kind: "staff", id: "leo", name: "Leo", level: "agent" };

export function options(shop: Shop, overrides: Partial<SupportOptions> = {}): SupportOptions {
  const orders = defineProcess({
    id: "orders",
    label: { en: "Orders", es: "Pedidos" },
    board: "steps",
    prefix: "ORD",
    steps: [
      { id: "payment", label: { en: "Payment", es: "Pago" } },
      { id: "shipping", label: { en: "Shipping", es: "Envío" } },
      { id: "delivered", label: "Delivered", rule: "Closes alone", last: true },
    ],
    causes: [
      {
        code: "ORD-REJECTED",
        step: "payment",
        title: "The payment was rejected",
        severity: "high",
        firstResponseMinutes: 60,
        solutionMinutes: 24 * 60,
        requiredData: ["phone"],
        replies: [
          {
            name: "Try another card",
            subject: "Your order {{order}}",
            text: "Hi {{name}},\n\nYour payment was rejected.",
          },
        ],
      },
      {
        code: "ORD-UNFINISHED",
        step: "payment",
        title: "The payment did not finish",
        firstResponseMinutes: 120,
        solutionMinutes: 48 * 60,
        resolver: "provider",
        resolverName: "The bank",
      },
    ],
    detect: watch<Order>({
      key: "order",
      load: ({ since, open }) =>
        Promise.resolve(shop.orders.filter(({ at, user }) => at >= since || open.includes(user))),
      owner: ({ user }) => user,
      at: ({ at }) => at,
      who: (ids) => shop.who(ids),
      signal: ({ id, status, at }, { before }) => {
        const common = { kind: "problem", evidence: id, related: { type: "order", id } } as const;
        const history = [{ at, text: "placed an order" }];
        if (status === "rejected") {
          return {
            ...common,
            cause: "ORD-REJECTED",
            summary: "Rejected by the bank",
            history,
            data: {
              phone: { value: "555-0100", note: "from the order", related: common.related },
            },
          };
        }
        if (status === "paying") {
          return at < before(minutes(30))
            ? { ...common, cause: "ORD-UNFINISHED", summary: "Still open", history }
            : { kind: "progress", step: "payment" };
        }
        if (status === "paid") return { kind: "progress", step: "shipping" };
        return { kind: "done", summary: "The order was shipped" };
      },
    }),
    progress: () => Promise.resolve({ payment: new Date("2026-01-01T00:00:00Z") }),
  });
  const returns = defineProcess({
    id: "returns",
    label: { en: "Returns", es: "Devoluciones" },
    steps: [{ id: "pickup", label: "Pickup" }],
  });
  return {
    brand: { name: "Acme", color: "#0f766e", footer: "The Acme support team" },
    processes: [orders, returns],
    team: () =>
      Promise.resolve([
        { id: "ana", name: "Ana", level: "lead" },
        { id: "leo", name: "Leo", level: "agent" },
      ]),
    people: {
      search: (term) =>
        Promise.resolve(
          [...shop.people.values()]
            .filter(({ name }) => name?.toLowerCase().includes(term.toLowerCase()))
            .map(({ id, name, email }) => ({ id, name, detail: email })),
        ),
      load: (id) => Promise.resolve(shop.who([id]).get(id) ?? null),
      describe: ({ person }) =>
        Promise.resolve(
          person ? { href: `/people/${person}`, lines: [{ label: "Orders", value: "2" }] } : null,
        ),
    },
    data: {
      phone: { label: { en: "Phone", es: "Teléfono" }, ask: "What is your phone number?" },
      receipt: { en: "Receipt", es: "Boleta" },
    },
    facts: {
      platform: {
        label: "Platform",
        values: { ios: { label: "iPhone", icon: "apple" }, web: "Website" },
        filter: true,
        anonymous: true,
        warn: (value) => (value === "symbian" ? { label: "Old phone" } : null),
      },
      city: { label: "City", card: true },
    },
    origins: { app: "App" },
    channels: [
      emailChannel(),
      defineChannel({
        id: "sms",
        label: "SMS",
        format: "text",
        availability: ({ phone }) =>
          phone ? { available: true, address: phone } : { available: false, reason: "No phone" },
        send: ({ to, text }) => {
          shop.texts.push({ to, text });
          return Promise.resolve({ status: "sent", id: "sms-1" });
        },
      }),
    ],
    variables: {
      ...defaultVariables,
      receipt: { label: { en: "Receipt", es: "Boleta" }, value: () => null },
    },
    relatedLink: ({ id }) => ({ href: `/orders/${id}`, label: `Order ${id}` }),
    ...overrides,
  };
}

export const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

/** The start of an iPhone photo, or of another file of the same family. */
export const heif = (brand = "heic") =>
  Uint8Array.from([0, 0, 0, 0x18, ...new TextEncoder().encode(`ftyp${brand}`), 0, 0, 0, 0]);

export const images = { publicUrl: "https://shop.example/api/", files: getFiles };

export const TEAM = "team@shop.example";

/** The provider of these tests already gives the email. */
export const inbox = {
  domain: "reply.example.com",
  name: "Acme support",
  forwardTo: `The team <${TEAM}>`,
  read: () => Promise.reject(new Error("Not in this test")),
  files: getFiles,
} satisfies SupportOptions["inbox"];

export interface SetupOptions {
  readonly db?: DatabaseAdapter;
  readonly email?: EmailAdapter;
  readonly support?: Partial<SupportOptions>;
  readonly shop?: Shop;
}

export async function setup(input: SetupOptions = {}) {
  const shop = input.shop ?? new Shop();
  const outbox = memoryEmail({ from: "Acme <support@example.com>" });
  const stored = memoryStorage();
  const config = defineConfig({
    db: input.db ?? memoryAdapter(),
    collections: [],
    email: input.email ?? outbox,
    admin: { timeZone: "America/New_York" },
    plugins: [
      support(options(shop, input.support)),
      files({
        stores: { main: { storage: stored } },
        rules: { "support-image": { store: "main" }, "support-attachment": { store: "main" } },
      }),
    ],
  });
  const qb = await createQuickben(config);
  return { qb, config, shop, outbox, stored };
}

/** A shop with one case: the payment of `u1` was rejected. */
export async function withIncident(input?: SetupOptions) {
  const app = await setup(input);
  app.shop.order("u1", "rejected");
  await runSupport(app.qb);
  const { id } = await onlyIncident(app.qb);
  return { ...app, id };
}

/** An email service that refuses the addresses in `refused`. */
export function refusing(address: string, retryable = false) {
  const outbox = memoryEmail({ from: "Acme <support@example.com>" });
  const refused = new Set([address]);
  const detail = "The mailbox does not exist";
  const email: EmailAdapter = {
    name: "refusing",
    send: (mail) =>
      typeof mail.to === "string" && refused.has(mail.to)
        ? Promise.resolve({ status: "failed", provider: "refusing", retryable, detail })
        : outbox.send(mail),
  };
  return { email, outbox, refused };
}

/**
 * A database that stops after `left` more transactions, and does `beforeWrite` once, inside the
 * next transaction that writes.
 */
export function breakable(db: DatabaseAdapter = memoryAdapter()) {
  const limit = { left: Infinity, beforeWrite: null as (() => Promise<unknown>) | null };
  const update =
    (tx: DatabaseAdapter): DatabaseAdapter["update"] =>
    async (...input) => {
      const { beforeWrite } = limit;
      limit.beforeWrite = null;
      await beforeWrite?.();
      return tx.update(...input);
    };
  const inside =
    (tx: DatabaseAdapter): DatabaseAdapter["transaction"] =>
    (work) =>
      tx.transaction((nested) => work(watched(nested)));
  const watched = (tx: DatabaseAdapter): DatabaseAdapter =>
    new Proxy(tx, {
      get: (target, name): unknown => {
        if (name === "update") return update(target);
        return name === "transaction" ? inside(target) : Reflect.get(target, name);
      },
    });
  const transaction: DatabaseAdapter["transaction"] = async (work) => {
    limit.left -= 1;
    if (limit.left < 0) throw new Error("The database is down");
    return inside(db)(work);
  };
  const get = (target: DatabaseAdapter, name: string): unknown =>
    name === "transaction" ? transaction : Reflect.get(target, name);
  return { limit, db: new Proxy(db, { get }) };
}

export const sentTo = ({ messages }: MemoryEmail) =>
  messages.map(({ to }) => to[0]?.address ?? "").toSorted((a, b) => a.localeCompare(b));

export const ago = (ms: number): Date => new Date(Date.now() - ms);
export const hour = minutes(60);
export const month = days(31);
