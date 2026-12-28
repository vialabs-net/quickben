import { findCustomers, readQuery } from "../data";

import type { NextRequest } from "next/server";

/** The pages after the first one. */
export function GET({ nextUrl: { searchParams } }: NextRequest) {
  const page = Math.max(1, Number(searchParams.get("page")) || 1);
  return Response.json(
    findCustomers(
      readQuery((name) => searchParams.get(name)),
      page,
    ),
  );
}
