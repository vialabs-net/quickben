import "@quickben/admin/styles.css";
import "./directory.css";

import { Directory } from "@quickben/admin/directory";
import { Suspense } from "react";

import { Customers } from "./customers";
import { findCustomers, readQuery } from "./data";

export const metadata = { title: "Directory · Quickben Playground" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

async function Results({ searchParams }: Readonly<{ searchParams: SearchParams }>) {
  const params = await searchParams;
  const query = readQuery((name) => {
    const value = params[name];
    return Array.isArray(value) ? value[0] : value;
  });
  return <Customers key={JSON.stringify(query)} initial={findCustomers(query)} query={query} />;
}

/** `@quickben/admin/directory`: search, filters in the header and rows that load on scroll. */
export default function DirectoryPage({ searchParams }: Readonly<{ searchParams: SearchParams }>) {
  return (
    <main className="directory-page">
      <Directory title="Customers">
        <Suspense>
          <Results searchParams={searchParams} />
        </Suspense>
      </Directory>
    </main>
  );
}
