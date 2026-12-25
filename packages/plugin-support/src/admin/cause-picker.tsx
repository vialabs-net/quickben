"use client";

import { ChevronDown, Plus, Search } from "lucide-react";
import { useState } from "react";

import { useCauses } from "./api";
import { useText } from "./context";
import { line } from "./icons";
import { Menu, MenuChoice, MenuItem } from "./menu";
import { plainText } from "./search";

import type { CauseInfo } from "../schemas";
import type { ReactNode } from "react";

export interface CausePickerProps {
  /** The catalog of this process. */
  readonly process: string;
  readonly value?: string | null;
  /** Offered first: the causes of the step where the person is. */
  readonly step?: string | null;
  /** Not offered. */
  readonly except?: string;
  readonly label: string;
  readonly className: string;
  readonly button: ReactNode;
  readonly onSelect: (cause: CauseInfo) => void;
  /** Offer to create the one that is missing, with what was typed. */
  readonly onCreate?: (title: string) => void;
}

/** The causes a person can choose: the ones of the step first, then by how often they happen. */
export function useCauseChoices(process: string, step?: string | null): CauseInfo[] {
  const causes = useCauses().data?.causes ?? [];
  const isHere = (cause: CauseInfo) => Number(Boolean(step) && cause.step === step);
  return causes
    .filter((cause) => cause.process === process && !cause.unclassified)
    .toSorted((a, b) => isHere(b) - isHere(a) || b.counts.recent - a.counts.recent);
}

function CauseOptions({
  process,
  value,
  step,
  except,
  onSelect,
  onCreate,
}: Omit<CausePickerProps, "label" | "className" | "button">) {
  const { t } = useText();
  const [search, setSearch] = useState("");
  const words = plainText(search);
  const found = useCauseChoices(process, step).filter(
    ({ id, title, code, explanation }) =>
      id !== except && plainText(`${title} ${code} ${explanation ?? ""}`).includes(words),
  );
  return (
    <>
      <label className="qbs-search">
        <Search {...line(15)} />
        <input
          type="search"
          value={search}
          placeholder={t("cause.search")}
          aria-label={t("cause.search")}
          onChange={(event) => {
            setSearch(event.currentTarget.value);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            if (found[0]) onSelect(found[0]);
          }}
        />
      </label>
      <div className="qbs-menu-scroll">
        {found.map((cause) => (
          <MenuChoice
            key={cause.id}
            title={cause.title}
            note={cause.explanation}
            checked={cause.id === value}
            onSelect={() => {
              onSelect(cause);
            }}
          />
        ))}
        {found.length === 0 && <p className="qbs-menu-none">{t("cause.noMatch")}</p>}
      </div>
      {onCreate && (
        <>
          <hr />
          <MenuItem
            icon={<Plus {...line(15)} />}
            onSelect={() => {
              onCreate(search.trim());
            }}
          >
            {search.trim() ? t("cause.createNamed", { title: search.trim() }) : t("cause.create")}
          </MenuItem>
        </>
      )}
    </>
  );
}

export function CausePicker({ label, className, button, ...options }: CausePickerProps) {
  return (
    <Menu
      label={label}
      className={className}
      kind="dialog"
      panelClassName="qbs-cause-menu"
      button={button}
      named
    >
      {(close) => (
        <CauseOptions
          {...options}
          onSelect={(cause) => {
            close();
            options.onSelect(cause);
          }}
          {...(options.onCreate
            ? {
                onCreate: (title: string) => {
                  close();
                  options.onCreate?.(title);
                },
              }
            : {})}
        />
      )}
    </Menu>
  );
}

/** The picker as an input of a form. */
export function CauseInput({
  text,
  ...props
}: Omit<CausePickerProps, "className" | "button"> & { readonly text: string }) {
  return (
    <CausePicker
      {...props}
      className="qbs-input"
      button={
        <>
          <span className="qbs-cut">{text}</span>
          <ChevronDown {...line(15)} />
        </>
      }
    />
  );
}
