/** What each mail app adds to an answer. The texts are as they write them in Spanish. */
import { describe, expect, it } from "vitest";

import { readMail, splitReply } from "../src/mail";

import { mailTo, rawMail } from "./mail";

const domain = "reply.example.com";
const address = `case-${"0f3a9b8c".repeat(4)}@${domain}`;
const support = `Soporte Tienda <${address}>`;
const answer = "Hola, me sale «Error 402».\n\nGracias,\nCamila";
const before = "Hola Camila:\n¿Qué mensaje viste en la pantalla?\n\nEquipo de soporte";
const marked = before
  .split("\n")
  .map((line) => `> ${line}`)
  .join("\n");
const outlook = [
  `De: ${support}`,
  "Enviado el: viernes, 25 de diciembre de 2026 10:30",
  "Para: Camila Rojas <camila@example.com>",
  "Asunto: Tu compra",
  "",
  before,
].join("\n");
const line = "_".repeat(32);

const apps: [string, string][] = [
  [
    "Gmail",
    `El vie, 25 dic 2026 a las 10:30, Soporte Tienda (<\n${address}>) escribió:\n\n${marked}`,
  ],
  [
    "Gmail in Chile",
    `El vie, 25 dic 2026 a la(s) 10:30 a.m., Soporte Tienda (\n${address}) escribió:\n\n${marked}`,
  ],
  [
    "Gmail in English",
    `On Fri, Dec 25, 2026 at 10:30 AM ${support.replace("<", "<\n")} wrote:\n\n${marked}`,
  ],
  ["Outlook for Windows", outlook],
  ["Outlook on the web", `${line}\n${outlook.replace("Enviado el", "Enviado")}`],
  [
    "Outlook for iPhone",
    `Obtener Outlook para iOS<https://example.com/app>\n${line}\n${outlook.replace("Enviado el", "Enviado")}`,
  ],
  ["Apple Mail", `> El 25-12-2026, a las 10:30, ${support} escribió:\n> \n${marked}`],
  [
    "iPhone",
    `Enviado desde mi iPhone\n\n> El 25-12-2026, a la(s) 10:30, ${support} escribió:\n> \n> \uFEFF\n${marked}`,
  ],
  [
    "Yahoo",
    `    En viernes, 25 de diciembre de 2026, 10:30:12 a. m. CLST, ${support} escribió:  \n \n ${before}`,
  ],
  [
    "Samsung",
    `Enviado desde mi Galaxy\n\n-------- Mensaje original --------\nDe: ${support} \nFecha: 25/12/26 10:30 a. m. (GMT-03:00) \nPara: camila@example.com \nAsunto: Tu compra \n\n${before}`,
  ],
];

describe("the text of an answer", () => {
  it.each(apps)("is apart from what %s adds", (_, rest) => {
    const { body, quoted } = splitReply(`${answer}\n\n${rest}`, domain);
    expect(body).toBe(answer);
    expect(quoted).toContain("¿Qué mensaje viste en la pantalla?");
  });

  it("is kept when it only looks like an earlier message", () => {
    const text = [
      "Hola:",
      "De: Santiago a Valparaíso me cobraron dos veces.",
      "El lunes hablé con ustedes y me dijeron que escribiera.",
    ].join("\n\n");
    expect(splitReply(text, domain)).toEqual({ body: text, quoted: "" });
  });

  it("is found under and between the earlier messages", () => {
    const under = `El vie, 25 dic 2026 a las 10:30, ${support} escribió:\n\n${marked}\n\nMe sale Error 402`;
    expect(splitReply(under, domain).body).toBe("Me sale Error 402");
    const between = "> ¿Qué mensaje viste?\nError 402\n> ¿Qué banco?\nEl de siempre";
    expect(splitReply(between, domain)).toEqual({
      body: "Error 402\nEl de siempre",
      quoted: "> ¿Qué mensaje viste?\n> ¿Qué banco?",
    });
  });

  it("can be empty", () => {
    const { body, quoted } = splitReply(marked, domain);
    expect(body).toBe("");
    expect(quoted).toContain("> Equipo de soporte");
  });
});

const read = async (raw: Uint8Array, from = "camila@example.com") =>
  readMail({ raw, from, to: [address], confirmedDomains: ["example.com"] });

describe("an email", () => {
  it("is read in the character set it declares", async () => {
    const head = [
      "From: camila@example.com",
      "Subject: =?iso-8859-1?Q?Se=F1al?=",
      "Content-Type: text/plain; charset=iso-8859-1",
      "Content-Transfer-Encoding: 8bit",
      "",
      "",
    ].join("\r\n");
    const raw = Buffer.concat([Buffer.from(head), Buffer.from("Mañana, señal\r\n", "latin1")]);
    expect(await read(raw)).toMatchObject({ subject: "Señal", text: "Mañana, señal" });
  });

  it("that has only HTML is read as text", async () => {
    const html =
      "<style>p{}</style><p>Me sale <b>Error</b> 402</p><script>alert(1)</script><p>Gracias</p>";
    const raw = Buffer.from(
      `From: camila@example.com\r\nContent-Type: text/html; charset=utf-8\r\n\r\n${html}`,
    );
    const { text } = await read(raw);
    expect(text).toMatch(/^Me sale Error 402\s+Gracias$/);
  });

  it("loses the characters that a database refuses, and keeps the rest", async () => {
    const text = "Uno\u0000 dos\u0007\r\n\ttres 👩‍💻 \uFFFC";
    const { text: clean } = await read(rawMail({ to: address, text }));
    expect(clean).toBe("Uno dos\n\ttres 👩‍💻");
  });

  it("is cut when it is huge", async () => {
    const { text } = await read(rawMail({ to: address, text: "a".repeat(200_000) }));
    expect(text).toHaveLength(50_000);
  });

  it("has the same id each time, with and without a Message-ID", async () => {
    for (const id of ["<one@example.com>", null]) {
      const raw = rawMail({ to: address, id });
      expect((await read(raw)).id).toBe((await read(Buffer.from(raw))).id);
      expect((await read(raw)).id).toMatch(/^[\da-f]{64}$/);
    }
    const [one, two] = ["One", "Two"].map((text) => rawMail({ to: address, id: null, text }));
    expect((await read(one ?? Buffer.of())).id).not.toBe((await read(two ?? Buffer.of())).id);
  });

  it.each([
    "Auto-Submitted: auto-replied",
    "Auto-Submitted: auto-generated; owner-email=x",
    "Precedence: bulk",
    "Precedence: auto_reply",
    "X-Autoreply: yes",
    "X-Autorespond: Fuera de la oficina",
    "X-Auto-Reply-From: camila@example.com",
  ])("is automatic with %s", async (header) => {
    expect((await read(rawMail({ to: address, headers: [header] }))).isAutomatic).toBe(true);
  });

  it("is automatic when a mail server sends it", async () => {
    expect((await read(rawMail({ to: address }), "")).isAutomatic).toBe(true);
    const bounce = rawMail({ to: address, from: "MAILER-DAEMON@mx.example.com" });
    expect((await read(bounce)).isAutomatic).toBe(true);
    const report = Buffer.from(
      "From: a@example.com\r\nContent-Type: multipart/report; boundary=x\r\n\r\n--x--",
    );
    expect((await read(report)).isAutomatic).toBe(true);
  });

  it("from a person is not automatic", async () => {
    const headers = ["Auto-Submitted: no", "X-Auto-Response-Suppress: DR", "Precedence: normal"];
    expect((await read(rawMail({ to: address, headers }))).isAutomatic).toBe(false);
  });

  it.each<[string, string, string[], boolean]>([
    ["its domain", "u1@example.com", ["example.com"], true],
    ["a part of its domain", "u1@example.com", ["mail.example.com"], true],
    ["the domain above", "u1@mail.example.com", ["example.com"], true],
    ["another domain", "u1@example.com", ["example.org", "notexample.com"], false],
    ["nothing", "u1@example.com", [], false],
  ])("is confirmed by %s", async (_, from, confirmed, expected) => {
    const mail = await readMail(mailTo(address, { from, confirmed }));
    expect(mail.isConfirmed).toBe(expected);
  });
});
