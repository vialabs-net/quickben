/** The endpoints, called as a person of the shop. */
import { handleEndpointRequest } from "@quickben/core/http";
import { generateOpenApi } from "@quickben/openapi";

import { ana, setup } from "./setup";

import type { SupportChange, SupportOptions } from "../src";
import type { QuickbenConfig, QuickbenUser } from "@quickben/core";

export async function api(support: Partial<SupportOptions> = {}) {
  const changes: SupportChange[] = [];
  const app = await setup({
    support: {
      onChange: (change) => {
        changes.push(change);
      },
      ...support,
    },
  });
  const call = async (
    method: string,
    path: string,
    body?: unknown,
    user: QuickbenUser | null = ana,
    agent?: string,
  ) => {
    const isBytes = body instanceof Uint8Array;
    const request = new Request(`http://shop.example/api${path}`, {
      method,
      ...(body === undefined
        ? {}
        : { body: isBytes ? Uint8Array.from(body) : JSON.stringify(body) }),
      headers: {
        "content-type": isBytes ? "image/png" : "application/json",
        ...(agent === undefined ? {} : { "user-agent": agent }),
      },
    });
    const response = await handleEndpointRequest(app.config, request, { user });
    if (!response) throw new Error(`No endpoint for ${method} ${path}`);
    const type = response.headers.get("content-type") ?? "";
    const data = type.includes("json") ? ((await response.json()) as unknown) : null;
    return { status: response.status, data: data as Record<string, never>, response };
  };
  return { ...app, call, changes };
}

const PUBLIC = new Set(["/support/images/{id}", "/support/inbound", "/support/opens/{id}"]);

/** Every route of the plugin that needs a person, with `x` as its parameters. */
export function routesOf(config: QuickbenConfig) {
  const routes = Object.entries(generateOpenApi(config).paths).flatMap(([path, item]) =>
    path.startsWith("/support/") && !PUBLIC.has(path)
      ? Object.keys(item)
          .filter((method) => ["get", "post", "put", "patch", "delete"].includes(method))
          .map((method) => ({
            method: method.toUpperCase(),
            path,
            url: path.replaceAll(/\{\w+\}/g, "x"),
          }))
      : [],
  );
  if (routes.length < 20) throw new Error("The routes were not found");
  return routes;
}
