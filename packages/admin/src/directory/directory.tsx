import Link from "next/link";

import { cn } from "../ui/cn";
import { isEmpty } from "../ui/empty";

import type { ReactNode } from "react";

/** Props of {@link Directory}. */
export interface DirectoryProps {
  /** Over the title: where the list is. */
  path?: ReactNode;
  title: string;
  /** At the end of the header. */
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}

/** The page of a list that people search and filter. Put a {@link DirectoryResults} in it. */
export function Directory({ path, title, aside, children, className }: Readonly<DirectoryProps>) {
  return (
    <div className={cn("qb-root qb-directory", className)}>
      <header>
        <div>
          {path ? <div className="qb-directory-path">{path}</div> : null}
          <h1>{title}</h1>
        </div>
        {aside}
      </header>
      <section aria-label={title}>{children}</section>
    </div>
  );
}

/** The first cell of a row: a picture, the name with its link and a line of details. */
export function DirectoryIdentity({
  media,
  title,
  href,
  hint,
  details,
}: Readonly<{
  media?: ReactNode;
  title: ReactNode;
  href: string;
  /** Tooltip of the title. */
  hint?: string;
  details?: readonly ReactNode[];
}>) {
  const shown = details?.filter((detail) => !isEmpty(detail)) ?? [];
  return (
    <div className="qb-directory-identity">
      {media}
      <div>
        <Link href={href} prefetch={false} title={hint}>
          {title}
        </Link>
        {shown.length > 0 ? (
          <ul>
            {shown.map((detail, index) => (
              <li key={index}>{detail}</li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}

/** A state in a cell, with a dot. */
export function DirectoryStatus({
  tone = "neutral",
  children,
}: Readonly<{ tone?: "neutral" | "success" | "warning"; children: ReactNode }>) {
  return (
    <span className="qb-directory-status" data-tone={tone}>
      {children}
    </span>
  );
}
