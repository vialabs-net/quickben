// @vitest-environment happy-dom
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { click, editorOf, openConsole, seen, type } from "./console";
import { causeByCode } from "./read";
import { images, PNG } from "./setup";

describe("the images of a message", () => {
  it("are left out until they are uploaded", async () => {
    const app = await openConsole({ support: { images } });
    const { id } = await causeByCode(app.qb, "ORD-UNFINISHED");
    act(() => {
      app.go(`/causes/${id}/replies/new`);
    });
    const editor = await editorOf();
    act(() => {
      editor.commands.insertContent({ type: "text", text: "/image" });
    });
    await screen.findByRole("option", { name: "Image" });
    click("option", "Image");
    type("Subject", "Look at this");
    type("Name of the reply", "With an image");
    const input = await screen.findByLabelText<HTMLInputElement>("Choose an image");
    fireEvent.change(input, {
      target: { files: [new File(["x"], "a.txt", { type: "text/plain" })] },
    });
    await seen("Use an image of up to 5 MB");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(true);
    fireEvent.change(input, {
      target: { files: [new File([PNG], "a.png", { type: "image/png" })] },
    });
    await waitFor(() => {
      expect(JSON.stringify(editor.getJSON())).toContain(
        "https://shop.example/api/support/images/",
      );
    });
  });
});
