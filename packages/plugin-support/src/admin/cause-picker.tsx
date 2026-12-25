"use client";

import { ChevronDown, Plus } from "lucide-react";
import { Fragment, useState } from "react";

import { useCauses } from "./api";
import { useOptions, useText } from "./context";
import { line } from "./icons";
import { Menu, MenuChoice, MenuItem } from "./menu";
import { SearchBox } from "./parts";
import { plainText } from "./search";

import type { CauseInfo } from "../schemas";
import type { ReactNode } from "react";

export interface CausePickerProps {
  /** The process of the case. Its causes go first. */
  readonly process: string;
  /** Without the causes of other processes. */
  readonly only?: boolean;
  readonly value?: string | null;
  /** The step where the person is: its most frequent cause is suggested. */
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

/** The causes of a process: the ones of the step first, then by how often they happen. */
export function useCauseChoices(process: string, step?: string | null): CauseInfo[] {
  const causes = useCauses().data?.causes ?? [];
  const isHere = (cause: CauseInfo) => Number(Boolean(step) && cause.step === step);
  return causes
    .filter((cause) => cause.process === process && !cause.unclassified)
    .toSorted((a, b) => isHere(b) - isHere(a) || b.counts.recent - a.counts.recent);
}

function CauseOptions({
  process,
  only = false,
  value,
  step,
  except,
  onSelect,
  onCreate,
}: Omit<CausePickerProps, "label" | "className" | "button">) {
  const { i18n, t } = useText();
  const { processes } = useOptions();
  const [search, setSearch] = useState("");
  const words = plainText(search);
  const own = useCauseChoices(process, step);
  const causes = useCauses().data?.causes ?? [];
  const suggested = own.find((cause) => step && cause.step === step && cause.id !== value);
  const others = causes
    .filter((cause) => !only && cause.process !== process && !cause.unclassified)
    .toSorted((a, b) => b.counts.recent - a.counts.recent);
  const matches = ({ id, title, code, explanation }: CauseInfo) =>
    id !== except && plainText(`${title} ${code} ${explanation ?? ""}`).includes(words);
  const groups = [
    { title: t("cause.suggested"), causes: suggested ? [suggested] : [] },
    ...processes
      .toSorted((a, b) => Number(b.id === process) - Number(a.id === process))
      .map(({ id, label }) => ({
        title: i18n.text(label),
        causes: [...own, ...others].filter((cause) => cause.process === id && cause !== suggested),
      })),
  ]
    .map((group) => ({ ...group, causes: group.causes.filter(matches) }))
    .filter((group) => group.causes.length > 0);
  const [first] = groups.flatMap((group) => group.causes);
  const missing = search.trim();
  return (
    <>
      <SearchBox
        value={search}
        label={t("cause.search")}
        onChange={setSearch}
        onEnter={() => {
          if (first) onSelect(first);
        }}
      />
      <div className="qbs-menu-scroll">
        {groups.map((group) => (
          <Fragment key={group.title}>
            {groups.length > 1 && <h3>{group.title}</h3>}
            {group.causes.map((cause) => (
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
          </Fragment>
        ))}
        {!first && <p className="qbs-menu-none">{t("cause.noMatch")}</p>}
      </div>
      {onCreate && (
        <>
          <hr />
          <MenuItem
            icon={<Plus {...line(15)} />}
            onSelect={() => {
              onCreate(missing);
            }}
          >
            {missing ? t("cause.createNamed", { title: missing }) : t("cause.create")}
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
