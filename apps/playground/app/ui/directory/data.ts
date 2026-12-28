import { directoryOrder } from "@quickben/admin/directory";

const PLANS = ["Free", "Team", "Business"] as const;
const COUNTRIES = ["Chile", "Kenya", "Norway", "Portugal"] as const;
const PAGE_SIZE = 20;

/** The first one is the default. */
export const ORDER = [
  { value: "joined", label: "Joined", direction: "desc" },
  { value: "name", label: "Name" },
  { value: "seats", label: "Seats", direction: "desc" },
] as const;

export interface Customer {
  id: string;
  name: string;
  email: string;
  plan: string;
  country: string;
  seats: number;
  active: boolean;
  joined: string;
}

export interface CustomersPage {
  items: Customer[];
  page: number;
  hasNext: boolean;
}

export const plans = PLANS.map((plan) => ({ value: plan, label: plan }));

const customers: Customer[] = ["Amber", "Birch", "Cedar", "Delta", "Ember", "Fjord", "Granite"]
  .flatMap((first) =>
    ["Bakery", "Cycles", "Foods", "Logistics", "Paper", "Studio", "Tools", "Works"].map(
      (second) => `${first} ${second}`,
    ),
  )
  .map((name, index) => {
    const id = name.toLowerCase().replace(" ", "-");
    return {
      id,
      name,
      email: `hello@${id}.example`,
      plan: PLANS[(index * 5) % 3] ?? PLANS[0],
      country: COUNTRIES[(index * 7) % 4] ?? COUNTRIES[0],
      seats: 3 + ((index * 37) % 240),
      active: index % 6 !== 4,
      joined: new Date(Date.UTC(2025, 0, 6 + ((index * 53) % 680))).toISOString().slice(0, 10),
    };
  });

/** What the address asks for. */
export function readQuery(get: (name: string) => string | null | undefined) {
  const seats = Number(get("seats"));
  return {
    search: get("search")?.trim() ?? "",
    plan: PLANS.find((plan) => plan === get("plan")) ?? "",
    seats: Number.isInteger(seats) && seats > 0 ? String(seats) : "",
    ...directoryOrder(ORDER, { sort: get("sort") ?? undefined, dir: get("dir") ?? undefined }),
  };
}

export type CustomersQuery = ReturnType<typeof readQuery>;

export function findCustomers(query: CustomersQuery, page = 1): CustomersPage {
  const { search, plan, seats, sort, dir } = query;
  const text = search.toLowerCase();
  const found = customers
    .filter(
      (customer) =>
        (customer.name.toLowerCase().includes(text) || customer.email.includes(text)) &&
        (!plan || customer.plan === plan) &&
        customer.seats >= Number(seats),
    )
    .sort((a, b) => {
      const by = sort === "seats" ? a.seats - b.seats : a[sort].localeCompare(b[sort]);
      return dir === "asc" ? by : -by;
    });
  const start = (page - 1) * PAGE_SIZE;
  return {
    items: found.slice(start, start + PAGE_SIZE),
    page,
    hasNext: found.length > start + PAGE_SIZE,
  };
}
