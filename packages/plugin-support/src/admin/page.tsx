import { SupportConsole } from "./console";

interface PageOptions {
  readonly basePath?: string;
  readonly apiUrl?: string;
}

/** The page of the admin: the console is a client component and draws every screen. */
export function createSupportPage({ basePath = "/admin", apiUrl = "/api" }: PageOptions) {
  return function SupportPage() {
    return <SupportConsole apiUrl={apiUrl} basePath={`${basePath.replace(/\/$/, "")}/support`} />;
  };
}
