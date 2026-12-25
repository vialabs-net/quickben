"use client";

import { useAdminI18n } from "@quickben/admin/i18n";
import { createContext } from "react";

import { emailEditorMessages } from "./messages";

import type { LocalizedText } from "@quickben/core";

/** What the editor offers besides text. */
export interface EmailEditorTools {
  readonly variables: readonly { readonly key: string; readonly label: LocalizedText }[];
  /** What a button can open. */
  readonly links: readonly { readonly label: LocalizedText; readonly url: string }[];
  readonly brand: { readonly name: string; readonly color: string };
  /** Saves an image and gives its address, or `null`. Without it there are no images. */
  readonly upload?: (file: File) => Promise<string | null>;
}

export const EmailEditorContext = createContext<EmailEditorTools>({
  variables: [],
  links: [],
  brand: { name: "", color: "#1f2937" },
});

export function useEmailText() {
  const i18n = useAdminI18n();
  return { i18n, t: i18n.scope(emailEditorMessages).t };
}
