// @vitest-environment happy-dom
import { AdminI18nProvider, createAdminI18n } from "@quickben/admin/i18n";
import { defineConfig, devAuth, getQuickben, memoryEmail } from "@quickben/core";
import { handleEndpointRequest } from "@quickben/core/http";
import { memoryAdapter } from "@quickben/db-memory";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderEmailTemplate, templates } from "../../src";
import { templatesAdmin } from "../../src/admin";
import { previewAction, publishAction, resetAction } from "../../src/admin/actions";
import { actAs } from "../next-mocks";

import { brand, email, invitation, values } from "./fixtures";

import type { EmailAdapter, QuickbenConfig, QuickbenUser } from "@quickben/core";
import type { ReactElement } from "react";

const editor = { id: "ed", email: "ed@example.com", roles: ["editor"] };
const viewer = { id: "vi", email: "vi@example.com" };
const outbox = memoryEmail({ from: "Acme <hello@example.com>" });
const url = "https://api.example.com/api/email-templates/invitation/test";

async function callApi(
  config: QuickbenConfig,
  user: QuickbenUser | null,
  to: string,
  init: RequestInit,
) {
  const headers = { "content-type": "application/json" };
  const request = new Request(to, { ...init, headers });
  return (await handleEndpointRequest(config, request, { user })) ?? new Response(null);
}

function open(sender: EmailAdapter = outbox) {
  const config = defineConfig({
    db: memoryAdapter(),
    collections: [],
    plugins: [
      templates({
        emails: { brand, kinds: [invitation] },
        access: { manage: ({ user }) => user?.roles?.includes("editor") === true },
      }),
    ],
    auth: devAuth(),
    email: sender,
  });
  const [page] = templatesAdmin(config, { apiUrl: "https://api.example.com/api" }).pages ?? [];
  const test = (user: QuickbenUser | null, content?: unknown, to = url) =>
    callApi(config, user, to, { method: "POST", body: JSON.stringify({ content }) });
  const show = async (locale = "en", ...segments: string[]) => {
    const i18n = createAdminI18n({ locale, timeZone: "UTC", overrides: {} });
    const Page = page?.component as unknown as (props: object) => Promise<ReactElement>;
    const element = await Page({ segments, basePath: "/admin", i18n, searchParams: {} });
    render(<AdminI18nProvider value={i18n.data}>{element}</AdminI18nProvider>);
  };
  return { config, show, test };
}

beforeEach(() => {
  outbox.messages.length = 0;
  actAs(editor);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the test of an email", () => {
  it("goes only to the signed-in user, with the unsaved text", async () => {
    const { test } = open();
    const response = await test(editor, email("{{name}}, a test"));
    expect([response.status, await response.json()]).toEqual([200, { to: editor.email }]);
    expect(outbox.messages).toHaveLength(1);
    expect(outbox.messages[0]).toMatchObject({
      to: [{ address: editor.email }],
      cc: [],
      bcc: [],
      subject: "Ada, a test",
    });
  });

  it("is only for who edits", async () => {
    const { test } = open();
    for (const [user, status] of [
      [viewer, 403],
      [null, 401],
    ] as const) {
      actAs(user);
      expect((await test(user, email("Hi"))).status).toBe(status);
      expect(await publishAction("/admin", "invitation", email("Hi"))).toMatchObject({ ok: false });
      expect(await resetAction("/admin", "invitation")).toMatchObject({ ok: user !== null });
    }
    expect(outbox.messages).toHaveLength(0);
  });

  it("says when it did not go out", async () => {
    const { test } = open(memoryEmail());
    expect((await test(editor, email("Hi"))).status).toBe(502);
    expect((await test(editor)).status).toBe(400);
    const nope = await test(editor, email("Hi"), url.replace("invitation", "nope"));
    expect(nope.status).toBe(404);
  });
});

describe("the page of the emails", () => {
  it("lists them and edits one: preview, problems, publish and back to the original", async () => {
    const { config, show } = open();
    await show();
    expect(screen.getByRole("heading", { name: "Emails" })).toBeTruthy();
    expect(screen.getByText("Original text")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Edit Invitation" }).getAttribute("href")).toBe(
      "/admin/emails/invitation",
    );
    cleanup();

    await show("en", "invitation");
    await screen.findByRole("textbox", { name: "Message" }, { timeout: 5000 });
    const preview = await screen.findByTitle("Preview");
    expect(preview.getAttribute("srcdoc")).toContain("Hi Ada,");
    expect(screen.queryByRole("button", { name: "Download PDF" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Back to the original text" })).toBeNull();
    expect(screen.queryByText("Unsaved changes")).toBeNull();

    const subject = screen.getByLabelText("Subject");
    fireEvent.change(subject, { target: { value: "Join {{boss}}" } });
    const problems = await screen.findByRole("region", { name: "Problems" });
    expect(problems.textContent).toContain(
      "The variable “boss” does not exist. You can use {{name}} or {{team}}",
    );
    fireEvent.change(subject, { target: { value: "Welcome, {{name}}" } });
    const send = vi.fn(() => Promise.reject(new TypeError("Offline")));
    vi.stubGlobal("fetch", send);
    fireEvent.click(screen.getByRole("button", { name: "Send me a test" }));
    await screen.findByText("The test could not be sent. Try again later.");
    vi.stubGlobal("fetch", (to: string, init: RequestInit) => callApi(config, editor, to, init));
    fireEvent.click(screen.getByRole("button", { name: "Send me a test" }));
    await screen.findByText("Test sent to ed@example.com");
    expect(outbox.messages[0]?.subject).toBe("Welcome, Ada");

    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    const dialog = screen.getByRole("alertdialog");
    expect(dialog.textContent).toContain("The next email uses it.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish" }));
    await screen.findByText("Version 1 published");
    const qb = await getQuickben(config);
    const sent = async () => (await renderEmailTemplate(qb, "invitation", values)).subject;
    expect(await sent()).toBe("Welcome, Grace");
    cleanup();

    await show("es", "invitation");
    await screen.findByRole("textbox", { name: "Mensaje" }, { timeout: 5000 });
    fireEvent.click(screen.getByRole("button", { name: "Volver al texto original" }));
    fireEvent.click(screen.getByRole("button", { name: "Volver" }));
    await screen.findByText("El texto original está en uso");
    expect(screen.getByLabelText<HTMLInputElement>("Asunto").value).toBe("Join {{team}}");
    expect(await sent()).toBe("Join Navy");
  });

  it("only shows it to who cannot edit", async () => {
    actAs(viewer);
    const { show } = open();
    await show("en", "invitation");
    const editorBox = await screen.findByRole("textbox", { name: "Message" }, { timeout: 5000 });
    expect(editorBox.closest("[inert]")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send me a test" })).toBeNull();
    await waitFor(() => {
      expect(screen.getByTitle("Preview")).toBeTruthy();
    });
  });

  it("does not preview for who cannot read", async () => {
    open();
    actAs(null);
    expect(await previewAction("/admin", "invitation", email("Hi"))).toMatchObject({
      code: "unauthorized",
    });
  });
});
