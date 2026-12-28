import { memoryEmail } from "@quickben/core";
import { singleton } from "@quickben/next";
import { getFiles } from "@quickben/plugin-files";
import {
  chatChannel,
  days,
  defaultVariables,
  defineProcess,
  emailChannel,
  hours,
  minutes,
  receiveMessage,
  runSupport,
  support,
  watch,
} from "@quickben/plugin-support";

import type { Quickben } from "@quickben/core";
import type { Signal, SubjectWithFacts, WatchContext } from "@quickben/plugin-support";

/**
 * Support demo switch. Start the playground with `QUICKBEN_SUPPORT=1` to add
 * `@quickben/plugin-support` over the orders of a made-up shop. The admin gets a Support page.
 * Nothing leaves the server: emails and texts stay in memory.
 */
export const supportEnabled = process.env.QUICKBEN_SUPPORT === "1";

/** The emails the demo "sent". */
export const demoOutbox = singleton("playground-support-outbox", () =>
  memoryEmail({ from: "Harbor Books <help@example.com>" }),
);

interface Shopper {
  readonly id: string;
  readonly name: string | null;
  readonly email: string | null;
  readonly phone: string | null;
  readonly platform: "ios" | "android" | "web";
  readonly version: string | null;
}

interface Order {
  readonly id: string;
  readonly shopper: string;
  /** Hours ago. */
  readonly placed: number;
  readonly end: "rejected" | "unfinished" | "unknown" | "late" | "delivered";
  /** Hours ago the problem went away, when it did. */
  readonly solved?: number;
}

const people: Shopper[] = (
  [
    ["Ada Lovelace", "ios", "3.4.0"],
    ["Alan Turing", "android", "3.3.1"],
    ["Grace Hopper", "web", null],
    ["Katherine Johnson", "ios", "3.4.0"],
    ["Edsger Dijkstra", "android", "2.9.0"],
    ["Barbara Liskov", "web", null],
    ["Donald Knuth", "ios", "3.4.0"],
    ["Margaret Hamilton", "ios", "3.3.1"],
    ["Tim Berners-Lee", "web", null],
    ["Radia Perlman", "android", "3.4.0"],
    ["Dennis Ritchie", "android", "3.4.0"],
    ["Hedy Lamarr", "ios", "2.9.0"],
    ["Claude Shannon", "web", null],
    ["Annie Easley", "ios", "3.4.0"],
    ["John von Neumann", "android", "3.3.1"],
    ["Mary Jackson", "ios", "3.4.0"],
  ] as const
).map(([name, platform, version], index) => ({
  id: `s${String(index + 1)}`,
  name,
  email: `${name.toLowerCase().replaceAll(/[^a-z]+/g, ".")}@example.com`,
  phone: index % 3 === 2 ? null : `555-01${String(index + 10)}`,
  platform,
  version,
}));

const orders: Order[] = (
  [
    ["s1", 3, "rejected"],
    ["s2", 30, "rejected"],
    ["s3", 5, "unfinished"],
    ["s4", 80, "late"],
    ["s5", 26, "rejected"],
    ["s6", 7, "unknown"],
    ["s7", 9, "unfinished"],
    ["s8", 11, "rejected"],
    ["s9", 100, "late"],
    ["s10", 4, "unfinished"],
    ["s11", 2, "unknown"],
    ["s12", 28, "rejected"],
    ["s13", 200, "rejected", 180],
    ["s14", 300, "unfinished", 280],
    ["s15", 420, "rejected", 380],
    ["s16", 500, "late", 400],
    ["s13", 620, "unfinished", 600],
    ["s14", 640, "rejected", 610],
    ["s16", 40, "delivered"],
  ] as const
).map(([shopper, placed, end, solved], index) => ({
  id: String(1042 + index),
  shopper,
  placed,
  end,
  ...(solved === undefined ? {} : { solved }),
}));

const start = singleton("playground-support-start", () => new Date());
const hoursAgo = (count: number) => new Date(start.getTime() - hours(count));

function who(ids: readonly string[]): Map<string, SubjectWithFacts> {
  return new Map(
    people
      .filter(({ id }) => ids.includes(id))
      .map(({ id, name, email, phone, platform, version }) => [
        id,
        {
          subject: {
            key: `shopper:${id}`,
            person: id,
            origin: platform === "web" ? "web" : "app",
            name,
            email,
            phone,
          },
          facts: { platform, version },
        },
      ]),
  );
}

function orderSignal({ id, placed, end, solved }: Order, { now, before }: WatchContext): Signal {
  const at = hoursAgo(placed);
  if (end === "delivered" || (solved !== undefined && now >= hoursAgo(solved))) {
    return { kind: "done", summary: "The order was delivered" };
  }
  const problem = {
    kind: "problem",
    evidence: id,
    related: { type: "order", id },
    since: at,
    history: [
      { at: new Date(at.getTime() - minutes(6)), text: "Added two books to the cart" },
      { at, text: `Placed order ${id}` },
    ],
  } as const;
  if (end === "rejected") {
    return {
      ...problem,
      cause: "ORD-REJECTED",
      summary: "The bank rejected the card twice",
      data: { orderNumber: { value: id, note: "from the order" } },
    };
  }
  if (end === "unfinished" && at < before(hours(1))) {
    return { ...problem, cause: "ORD-UNFINISHED", summary: "Left at the payment page" };
  }
  if (end === "late" && at < before(days(2))) {
    return { ...problem, cause: "ORD-LATE", summary: "The carrier has not picked it up" };
  }
  if (end === "unknown") {
    return { ...problem, cause: "ORD-UNCLASSIFIED", summary: "It says my address is not valid" };
  }
  return { kind: "progress", step: end === "late" ? "shipping" : "payment" };
}

const ordersProcess = defineProcess({
  id: "orders",
  label: { en: "Orders", es: "Pedidos" },
  board: "steps",
  prefix: "ORD",
  steps: [
    { id: "account", label: { en: "Account", es: "Cuenta" } },
    {
      id: "payment",
      label: { en: "Payment", es: "Pago" },
      rule: { en: "Opens one hour after an unpaid order", es: "Se abre tras una hora sin pagar" },
    },
    {
      id: "shipping",
      label: { en: "Shipping", es: "Envío" },
      rule: { en: "Opens after two days without a pickup", es: "Se abre tras dos días sin retiro" },
    },
    {
      id: "delivered",
      label: { en: "Delivered", es: "Entregado" },
      rule: { en: "Closes on its own", es: "Se cierra solo" },
      last: true,
    },
  ],
  causes: [
    {
      code: "ORD-REJECTED",
      step: "payment",
      title: "The bank rejected the payment",
      explanation: "The card was declined. The order waits for another payment.",
      severity: "high",
      firstResponseMinutes: 120,
      solutionMinutes: 24 * 60,
      requiredData: ["orderNumber", "phone"],
      knownSolution:
        "Check the reason in the payment provider\nAsk for another card\nSend the payment link",
      replies: [
        {
          name: "Pay with another card",
          subject: "Your order {{order}} is waiting",
          text: [
            "Hi {{name}},",
            "Your bank did not accept the payment of order {{order}}. We keep your books for three days.",
            {
              type: "button",
              attrs: { label: "Pay with another card", href: "https://example.com/pay" },
            },
            "{{sender}}",
          ],
        },
        {
          name: "Call the bank",
          subject: "About the payment of your order",
          text: "Hi {{name}},\n\nYour bank asks you to confirm the purchase. Call them and try again.\n\n{{sender}}",
        },
      ],
    },
    {
      code: "ORD-UNFINISHED",
      step: "payment",
      title: "The payment did not finish",
      explanation: "The person left the payment page and did not come back.",
      firstResponseMinutes: 240,
      solutionMinutes: 48 * 60,
      replies: [
        {
          name: "Finish your order",
          subject: "Your books are in the cart",
          text: "Hi {{name}},\n\nYour order is one step away. Do you need help to finish it?\n\n{{sender}}",
        },
      ],
    },
    {
      code: "ORD-LATE",
      step: "shipping",
      title: "The carrier did not pick up the order",
      firstResponseMinutes: 480,
      solutionMinutes: 72 * 60,
      resolver: "provider",
      resolverName: "The carrier",
      replies: [
        {
          name: "Your order is late",
          subject: "Your order {{order}} leaves soon",
          text: "Hi {{name}},\n\nThe carrier is late with your order. We will write to you when it leaves.\n\n{{sender}}",
        },
      ],
    },
  ],
  detect: watch<Order>({
    key: "order",
    load: ({ now }) => Promise.resolve(orders.filter(({ placed }) => hoursAgo(placed) <= now)),
    owner: ({ shopper }) => shopper,
    at: ({ placed }) => hoursAgo(placed),
    who,
    signal: orderSignal,
  }),
});

const returnsProcess = defineProcess({
  id: "returns",
  label: { en: "Returns", es: "Devoluciones" },
  prefix: "RET",
  steps: [
    { id: "request", label: { en: "Request", es: "Solicitud" } },
    { id: "refund", label: { en: "Refund", es: "Reembolso" } },
  ],
  causes: [
    {
      code: "RET-REFUND",
      step: "refund",
      title: "The refund did not arrive",
      firstResponseMinutes: 240,
      solutionMinutes: 72 * 60,
      replies: [
        {
          name: "Your refund is on its way",
          subject: "Your refund",
          text: "Hi {{name}},\n\nWe sent your refund. Banks take up to five days.\n\n{{sender}}",
        },
      ],
    },
  ],
});

/** The support plugin of the playground. */
export const playgroundSupport = support({
  brand: { name: "Harbor Books", color: "#0f766e", footer: "Harbor Books, 12 Harbor Street" },
  processes: [ordersProcess, returnsProcess],
  team: () =>
    Promise.resolve([
      { id: "admin", name: "Sam Rivera", email: "admin@example.com", level: "lead" },
      { id: "editor", name: "Noa Castillo", email: "editor@example.com", level: "agent" },
    ]),
  overdueEmails: { url: "http://localhost:3000/admin/support", email: demoOutbox },
  people: {
    search: (term) =>
      Promise.resolve(
        people
          .filter(({ name, email }) =>
            `${name ?? ""} ${email ?? ""}`.toLowerCase().includes(term.toLowerCase()),
          )
          .map(({ id, name, email }) => ({ id, name, detail: email })),
      ),
    load: (id) => Promise.resolve(who([id]).get(id) ?? null),
    describe: ({ person }) => {
      const count = orders.filter(({ shopper }) => shopper === person).length;
      return Promise.resolve({
        lines: [{ label: { en: "Orders", es: "Pedidos" }, value: String(count) }],
      });
    },
  },
  data: {
    orderNumber: { en: "Order number", es: "Número de pedido" },
    phone: {
      label: { en: "Phone", es: "Teléfono" },
      ask: { en: "What is your phone number?", es: "¿Cuál es tu número de teléfono?" },
    },
  },
  facts: {
    platform: {
      label: { en: "Device", es: "Dispositivo" },
      values: {
        ios: { label: "iPhone", icon: "apple" },
        android: { label: "Android", icon: "android" },
        web: { label: "Web", icon: "monitor" },
      },
      card: true,
      filter: true,
      anonymous: true,
    },
    version: {
      label: { en: "Version", es: "Versión" },
      filter: true,
      anonymous: true,
      warn: (version) =>
        version.startsWith("2.")
          ? {
              label: { en: `Old app ${version}`, es: `App antigua ${version}` },
              hint: { en: "The current version is 3.4.0", es: "La versión actual es la 3.4.0" },
            }
          : null,
    },
  },
  origins: { app: { label: "App", icon: "smartphone" }, web: { label: "Web", icon: "monitor" } },
  variables: {
    ...defaultVariables,
    order: { label: { en: "Order", es: "Pedido" }, value: ({ related }) => related?.id },
  },
  closing: {
    subject: "Your problem is solved",
    text: "Hi {{name}},\n\nEverything is ready. Write to us if you need more help.\n\n{{sender}}",
  },
  links: [
    { label: { en: "Pay the order", es: "Pagar el pedido" }, url: "https://example.com/pay" },
    { label: { en: "My orders", es: "Mis pedidos" }, url: "https://example.com/orders" },
  ],
  channels: [
    emailChannel(),
    chatChannel({
      id: "chat",
      label: "WhatsApp",
      send: () => Promise.resolve({ status: "sent", id: crypto.randomUUID() }),
    }),
  ],
  files: getFiles,
  images: {
    publicUrl: `${process.env.PLAYGROUND_URL ?? "http://localhost:3000"}/api`,
    files: getFiles,
  },
  relatedLink: ({ id }) => ({ href: "/", label: { en: `Order ${id}`, es: `Pedido ${id}` } }),
});

/** Replay the last month of the shop once, so the boards and the figures have something. */
export async function seedSupport(qb: Quickben): Promise<void> {
  const system = { user: null, overrideAccess: true };
  if ((await qb.count("support-incidents", {}, system)) > 0) return;
  for (let ago = 648; ago > 0; ago -= 36) await runSupport(qb, hoursAgo(ago));
  await runSupport(qb);
  const [writer] = who(["s11"]).values();
  if (!writer) return;
  await receiveMessage(qb, {
    channel: "chat",
    id: "demo",
    from: writer.subject.phone ?? "555-0199",
    text: "Hi, I need help with my order.\nI got: This address is not valid",
    at: hoursAgo(1),
    incident: { ...writer, process: "orders", identified: true },
  });
}
