"use client";

import useSWR, { useSWRConfig } from "swr";

import { useSupport } from "./context";

import type {
  Board,
  CauseDetail,
  CauseInfo,
  IncidentDetail,
  SupportOptionsData,
  TeamLoad,
} from "../schemas";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Why the plugin refused it, e.g. `already_open`. */
    readonly reason: string | null = null,
    readonly details: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
    this.name = "ApiError";
  }
}

interface ErrorBody {
  readonly error?: {
    readonly message?: string;
    readonly details?: Readonly<Record<string, unknown>> | null;
  };
}

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** Sends the requests of the console. The same as `fetch`, always with a string and options. */
export type Send = (url: string, init: RequestInit) => Promise<Response>;

export interface Api {
  readonly url: string;
  readonly send: Send;
}

/** Call the API of the plugin. `body` is JSON, or a file to upload. */
export async function request<T>(
  api: Api,
  method: Method,
  path: string,
  body?: unknown,
): Promise<T> {
  const isFile = body instanceof Blob;
  const type = isFile ? body.type || "application/octet-stream" : "application/json";
  const payload = isFile ? body : JSON.stringify(body);
  let response: Response;
  try {
    response = await api.send(`${api.url}${path}`, {
      method,
      credentials: "same-origin",
      ...(body === undefined ? {} : { body: payload, headers: { "content-type": type } }),
    });
  } catch {
    throw new ApiError("No connection", 0);
  }
  const data = (await response.json().catch(() => null)) as T | ErrorBody | null;
  if (response.ok) return data as T;
  const { message, details } = (data as ErrorBody | null)?.error ?? {};
  const reason = typeof details?.reason === "string" ? details.reason : null;
  throw new ApiError(message ?? response.statusText, response.status, reason, details ?? {});
}

/** Read a file of the API. Its address alone would not carry the session that `send` adds. */
export async function readFile(api: Api, path: string, signal?: AbortSignal): Promise<Blob> {
  const response = await api
    .send(`${api.url}${path}`, {
      method: "GET",
      credentials: "same-origin",
      signal: signal ?? null,
    })
    .catch(() => null);
  if (!response?.ok) throw new ApiError("The file did not arrive", response?.status ?? 0);
  return response.blob();
}

/** Save a file of the API. */
export async function download(api: Api, path: string, name: string): Promise<void> {
  const url = URL.createObjectURL(await readFile(api, path));
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  link.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60_000);
}

export const paths = {
  options: "/support/options",
  board: "/support/board",
  team: "/support/team",
  causes: "/support/causes",
  cause: (id: string) => `/support/causes/${encodeURIComponent(id)}`,
  incident: (id: string) => `/support/incidents/${encodeURIComponent(id)}`,
  file: (incident: string, id: string) =>
    `/support/incidents/${encodeURIComponent(incident)}/files/${encodeURIComponent(id)}`,
} as const;

/** Data of the API, kept fresh while the page is open. `null` reads nothing. */
function useRead<T>(path: string | null, refreshInterval = 0) {
  const { api } = useSupport();
  return useSWR<T, ApiError>(path, (key: string) => request<T>(api, "GET", key), {
    refreshInterval,
    keepPreviousData: false,
    shouldRetryOnError: false,
  });
}

const SECONDS = 1000;
export const useOptionsData = () => useRead<SupportOptionsData>(paths.options);
export const useBoard = () => useRead<Board>(paths.board, 30 * SECONDS);
export const useTeam = () => useRead<TeamLoad>(paths.team);
export const useIncident = (id: string | null) =>
  useRead<IncidentDetail>(id === null ? null : paths.incident(id), 20 * SECONDS);
export const useCauses = () => useRead<{ causes: CauseInfo[] }>(paths.causes);
export const useCause = (id: string | null) =>
  useRead<CauseDetail>(id === null ? null : paths.cause(id));

/** Change something and read again what the screens show. Errors reach the caller. */
export function useSend() {
  const { api } = useSupport();
  const { mutate } = useSWRConfig();
  return async <T = unknown>(method: Method, path: string, body?: unknown): Promise<T> => {
    try {
      return await request<T>(api, method, path, body);
    } finally {
      await mutate((key) => typeof key === "string" && key !== paths.options);
    }
  };
}
