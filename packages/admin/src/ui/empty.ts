import type { ReactNode } from "react";

/** True for content that shows nothing. Zero is content. */
export const isEmpty = (value: ReactNode) =>
  value === null || value === undefined || value === "" || value === false;
