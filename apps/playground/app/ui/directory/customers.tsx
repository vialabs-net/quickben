"use client";

import {
  directoryHref,
  DirectoryIdentity,
  DirectoryResults,
  DirectoryStatus,
} from "@quickben/admin/directory";
import { useAdminI18n } from "@quickben/admin/i18n";
import { dayLabel } from "@quickben/admin/record";
import { Input } from "@quickben/admin/ui";

import { ORDER, plans } from "./data";

import type { CustomersPage, CustomersQuery } from "./data";
import type { DirectoryColumn } from "@quickben/admin/directory";

const columnsOf = ({ seats }: CustomersQuery): DirectoryColumn[] => [
  { label: "Customer", width: "36%" },
  { label: "Plan", width: "130px", filter: { name: "plan", label: "Plan", options: plans } },
  { label: "Country" },
  {
    label: "Seats",
    width: "150px",
    filter: {
      label: "Seats",
      ...(seats && { chosen: `${seats} or more` }),
      children: (
        <label>
          At least
          <Input type="number" name="seats" min={1} defaultValue={seats} />
        </label>
      ),
    },
  },
  { label: "Joined", width: "210px", order: "joined" },
];

/** The first page comes from the server; the next ones, from `/ui/directory/customers`. */
export function Customers({
  initial,
  query,
}: Readonly<{ initial: CustomersPage; query: CustomersQuery }>) {
  const i18n = useAdminI18n();
  return (
    <DirectoryResults
      columns={columnsOf(query)}
      filters={{
        action: "/ui/directory",
        label: "Filter customers",
        query: { ...query },
        search: { name: "search", label: "Search by name or email" },
        order: ORDER,
      }}
      initial={initial}
      next={(last) =>
        last?.hasNext
          ? directoryHref("/ui/directory/customers", { ...query }, { page: String(last.page + 1) })
          : null
      }
      load={async (address) => {
        const response = await fetch(address);
        if (!response.ok) throw new Error(response.statusText);
        return (await response.json()) as CustomersPage;
      }}
      getItemId={({ id }) => id}
      row={({ name, email, plan, country, seats, active, joined }) => {
        const href = directoryHref("/ui/record", { customer: name });
        return {
          href,
          openLabel: `Open ${name}`,
          cells: [
            <DirectoryIdentity key="name" title={name} href={href} details={[email]} />,
            plan,
            country,
            String(seats),
            <DirectoryStatus key="joined" tone={active ? "success" : "neutral"}>
              {active ? "Active" : "Paused"} since {dayLabel(joined, i18n)}
            </DirectoryStatus>,
          ],
        };
      }}
      count={(shown) => (shown === 1 ? "1 customer" : `${String(shown)} customers`)}
      empty="No customers match these filters."
    />
  );
}
