"use client";

import { Check, Copy, Info } from "lucide-react";
import { useId, useState } from "react";
import useSWR from "swr";

import { documentToText, fillKnown } from "../message";
import { resolvers, severities } from "../records";

import { paths, useCause, useCauses, useIncident } from "./api";
import { CauseInput } from "./cause-picker";
import { useGo, useOptions, useSupport, useText } from "./context";
import { firstName, term } from "./format";
import { line } from "./icons";
import { isAnswered } from "./message";
import { useCaseOperations } from "./operations";
import { Avatar, Checkbox, Choices, Dialog, Field, TextInput } from "./parts";
import { similarTo } from "./search";

import type { Resolver, Severity } from "../process";
import type { Card, CauseInfo, IncidentDetail, PersonMatches, ReplyPreview } from "../schemas";

type Closes = Readonly<{ onClose: () => void }>;

const OTHER = "";
const MAX_SOLUTIONS = 5;

/** Close a case and learn from it: its cause, what solved it, and tell the person. */
export function ResolveDialog({
  card,
  onClose,
}: Closes & Readonly<{ card: Card | IncidentDetail }>) {
  const { t } = useText();
  const { notify, outbox } = useSupport();
  const { closing, channels, processes } = useOptions();
  const { send, act, deliver, isBusy } = useCaseOperations();
  const name = useId();
  const [cause, setCause] = useState(card.cause.unclassified ? null : card.cause.id);
  const [choice, setChoice] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [isLearning, setLearning] = useState(true);
  const [isTelling, setTelling] = useState<boolean | null>(null);
  const { data: detail } = useCause(cause);
  const { data: incident } = useIncident(card.id);
  const solutions = (detail?.solutions ?? []).slice(0, MAX_SOLUTIONS);
  const isOther = choice === OTHER || solutions.length === 0;
  const reason = isOther ? text.trim() : (choice ?? "");
  const isSystem = processes.some(({ id, system }) => id === card.process && system);
  const email = channels.find(({ format }) => format === "email");
  const hasAddress = incident?.channels.some(({ id, address }) => id === email?.id && address);
  const goodbye = !isSystem && email && hasAddress ? closing : null;
  // By default, only to who asked for help or already got a message.
  const isWaiting = incident && (incident.detectedCause === null || isAnswered(incident));
  const tells = goodbye !== null && (isTelling ?? isWaiting === true);
  const path = paths.incident(card.id);
  const person = firstName(card.name) || t("case.anonymous");
  const resolve = async () => {
    await send("POST", `${path}/resolve`, { reason });
    notify({ text: t("notice.resolved", { person }) });
  };
  const submit = async () => {
    const isDone = await act(async () => {
      if (cause !== null && (cause !== card.cause.id || !card.cause.confirmed)) {
        await send("PUT", `${path}/cause`, { cause });
      }
      if (isOther && isLearning && detail) {
        const knownSolution = [detail.knownSolution, reason].filter(Boolean).join("\n");
        await send("PATCH", paths.cause(detail.id), { knownSolution });
      }
      if (!tells) await resolve();
    });
    if (!isDone) return;
    if (tells && email) {
      deliver(card.id, { channel: email.id, ...goodbye }, resolve);
      notify({
        text: t("notice.leaving", { person }),
        undo: () => {
          outbox.undo(card.id);
        },
      });
    }
    onClose();
  };
  const option = (value: string, label: string, note?: string) => (
    <label key={value} className="qbs-radio">
      <input
        type="radio"
        name={name}
        checked={choice === value}
        onChange={() => {
          setChoice(value);
        }}
      />
      <span>{label}</span>
      {note && <span className="qbs-end qbs-num">{note}</span>}
    </label>
  );
  return (
    <Dialog
      title={t("resolve.title")}
      sub={card.name}
      action={t(tells ? "resolve.andTell" : "action.resolve")}
      disabled={isBusy || cause === null || reason === ""}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <Field label={t("case.cause")} group>
        <CauseInput
          process={card.process}
          step={card.step}
          value={cause}
          label={t("cause.choose")}
          text={detail?.title ?? (cause === card.cause.id ? card.cause.title : t("cause.choose"))}
          onSelect={({ id }) => {
            setCause(id);
            setChoice(null);
          }}
        />
      </Field>
      <fieldset className="qbs-field">
        <legend>{t("cause.solvedBy")}</legend>
        {solutions.map((solution) =>
          option(solution.text, solution.text, t("count.times", { count: solution.count })),
        )}
        {solutions.length > 0 && option(OTHER, t("resolve.other"))}
        {isOther && (
          <>
            <TextInput
              value={text}
              label={t("resolve.sentence")}
              placeholder={t("resolve.sentence")}
              onChange={setText}
            />
            <Checkbox checked={isLearning} onChange={setLearning}>
              {t("resolve.learn")}
            </Checkbox>
          </>
        )}
      </fieldset>
      {goodbye && (
        <div className="qbs-field qbs-goodbye">
          <Checkbox checked={tells} onChange={setTelling}>
            {t("resolve.tell")}
          </Checkbox>
          {tells && (
            <p>
              <b>{goodbye.subject}</b>
              {fillKnown(documentToText(goodbye.body), incident?.variables ?? {})}
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}

export function ReopenDialog({
  card,
  onClose,
}: Closes & Readonly<{ card: Pick<Card, "id" | "name"> }>) {
  const { t } = useText();
  const { notify } = useSupport();
  const { send, act, isBusy } = useCaseOperations();
  const [reason, setReason] = useState("");
  const submit = async () => {
    const path = `${paths.incident(card.id)}/reopen`;
    if (!(await act(() => send("POST", path, { reason: reason.trim() })))) return;
    notify({ text: t("notice.reopened", { person: firstName(card.name) || t("case.anonymous") }) });
    onClose();
  };
  return (
    <Dialog
      title={t("reopen.title")}
      sub={card.name}
      action={t("action.reopen")}
      disabled={isBusy || reason.trim() === ""}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <Field label={t("reopen.reason")}>
        <TextInput value={reason} placeholder={t("reopen.example")} onChange={setReason} />
      </Field>
    </Dialog>
  );
}

const MIN_SEARCH = 2;

/** Open a case by hand, for someone who called or wrote elsewhere. */
export function NewIncidentDialog({
  process: initial,
  onClose,
}: Closes & Readonly<{ process: string | null }>) {
  const { i18n, t } = useText();
  const { processes, people } = useOptions();
  const go = useGo();
  const { send, run, read, isBusy } = useCaseOperations();
  const [process, setProcess] = useState(initial ?? processes[0]?.id ?? "");
  const [search, setSearch] = useState("");
  const [person, setPerson] = useState<PersonMatches[number] | null>(null);
  const [summary, setSummary] = useState("");
  const [cause, setCause] = useState<CauseInfo | null>(null);
  const term_ = search.trim();
  const query =
    people && person === null && term_.length >= MIN_SEARCH
      ? `/support/people?search=${encodeURIComponent(term_)}`
      : null;
  const { data: found } = useSWR<{ people: PersonMatches }>(
    query,
    (path: string) => read<{ people: PersonMatches }>(path),
    { keepPreviousData: true },
  );
  const matches = query === null ? [] : (found?.people ?? []);
  const story = summary.trim();
  const submit = async () => {
    const created = await run(() =>
      send<{ id: string }>("POST", "/support/incidents", {
        process,
        summary: story.length > 200 ? `${story.slice(0, 199)}…` : story,
        ...(story.length > 200 ? { note: story } : {}),
        ...(person ? { person: person.id } : {}),
        ...(cause ? { cause: cause.id } : {}),
      }),
    );
    if (!created) return;
    onClose();
    go(`/incidents/${created.id}`);
  };
  return (
    <Dialog
      title={t("new.title")}
      action={t("new.action")}
      disabled={isBusy || story === "" || (people && person === null && term_ !== "")}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      {people && (
        <Field label={t("new.person")} hint={t("optional")}>
          <TextInput
            value={person ? (person.name ?? person.detail ?? "") : search}
            placeholder={t("new.personExample")}
            onChange={(value) => {
              setPerson(null);
              setSearch(value);
            }}
          />
        </Field>
      )}
      {matches.length > 0 && (
        <div className="qbs-matches" role="listbox" aria-label={t("new.people")}>
          {matches.map((match) => (
            <button
              key={match.id}
              type="button"
              role="option"
              aria-selected={false}
              className="qbs-item"
              onClick={() => {
                setPerson(match);
              }}
            >
              <Avatar name={match.name ?? match.detail ?? ""} />
              <b className="qbs-cut">{match.name ?? match.detail}</b>
              {match.name && <span className="qbs-end qbs-cut">{match.detail}</span>}
            </button>
          ))}
        </div>
      )}
      {query !== null && found && matches.length === 0 && (
        <p className="qbs-hint">{t("new.nobody", { search: term_ })}</p>
      )}
      <Field label={t("new.story")}>
        <TextInput
          rows={3}
          value={summary}
          placeholder={t("new.storyExample")}
          onChange={setSummary}
        />
      </Field>
      {initial === null && processes.length > 1 && (
        <Field label={t("board.process")} group>
          <Choices
            label={t("board.process")}
            options={processes.map(({ id, label }) => ({ id, label: i18n.text(label) }))}
            value={process}
            onChange={(id) => {
              setProcess(id);
              setCause(null);
            }}
          />
        </Field>
      )}
      <Field label={t("case.cause")} hint={t("new.causeHint")} group>
        <CauseInput
          process={process}
          only
          value={cause?.id ?? null}
          label={t("cause.choose")}
          text={cause?.title ?? t("cause.unclassified")}
          onSelect={setCause}
        />
      </Field>
    </Dialog>
  );
}

/** Enough to catch what is missing: the server checks the rest. */
function looksLikeEmail(value: string): boolean {
  const [name, domain = "", ...rest] = value.split("@");
  return Boolean(name) && rest.length === 0 && domain.includes(".") && !/\s/.test(value);
}

/** Correct the address of a person, and send again what did not arrive. */
export function ContactDialog({
  incident: { id, email: current, failed = null },
  onClose,
}: Closes &
  Readonly<{ incident: Pick<Card, "id" | "email"> & Partial<Pick<IncidentDetail, "failed">> }>) {
  const { t } = useText();
  const { notify } = useSupport();
  const { channels } = useOptions();
  const { send, act, deliver, isBusy } = useCaseOperations();
  const [email, setEmail] = useState(current ?? "");
  const value = email.trim();
  const isAgain = channels.some(
    ({ id: channel, format }) => channel === failed?.channel && format === "email",
  );
  const submit = async () => {
    if (!(await act(() => send("PUT", `${paths.incident(id)}/contact`, { email: value })))) return;
    onClose();
    if (!failed || !isAgain) {
      notify({ text: t("notice.contactSaved") });
      return;
    }
    const { channel, subject, body, reply, requests } = failed;
    deliver(id, { channel, subject, body, requests, ...(reply ? { reply } : {}) });
  };
  return (
    <Dialog
      title={t(current ? "contact.correct" : "contact.add")}
      sub={
        isAgain && failed?.recipient
          ? t("contact.wrong", { email: failed.recipient })
          : t("contact.where")
      }
      action={t(isAgain ? "contact.saveAndSend" : "action.save")}
      disabled={isBusy || !looksLikeEmail(value) || value === current}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <Field label={t("contact.email")}>
        <TextInput
          type="email"
          value={email}
          placeholder={t("contact.example")}
          onChange={setEmail}
        />
      </Field>
    </Dialog>
  );
}

/** Hand the case to development or a provider, or take it back. */
export function HandOffDialog({
  incident,
  onClose,
}: Closes & Readonly<{ incident: IncidentDetail }>) {
  const { t } = useText();
  const { notify } = useSupport();
  const { send, act, isBusy } = useCaseOperations();
  const [resolver, setResolver] = useState<Resolver>(
    incident.resolver === "support" ? "development" : "support",
  );
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const isProvider = resolver === "provider";
  const submit = async () => {
    const isDone = await act(() =>
      send("POST", `${paths.incident(incident.id)}/handoff`, {
        resolver,
        note: note.trim(),
        ...(name.trim() && isProvider ? { name: name.trim() } : {}),
      }),
    );
    if (!isDone) return;
    notify({ text: t("notice.handedOff", { resolver: t(`resolver.${resolver}`) }) });
    onClose();
  };
  return (
    <Dialog
      title={t("handoff.title")}
      sub={t("handoff.sub")}
      action={t("handoff.action")}
      disabled={isBusy || note.trim() === ""}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <ResolverField label={t("handoff.who")} value={resolver} onChange={setResolver} />
      {isProvider && (
        <Field label={t("handoff.name")} hint={t("optional")}>
          <TextInput value={name} maxLength={120} onChange={setName} />
        </Field>
      )}
      <Field label={t("handoff.note")}>
        <TextInput
          rows={3}
          value={note}
          placeholder={t("handoff.noteExample")}
          onChange={setNote}
        />
      </Field>
    </Dialog>
  );
}

function ResolverField({
  label,
  value,
  onChange,
}: Readonly<{ label: string; value: Resolver; onChange: (value: Resolver) => void }>) {
  const { t } = useText();
  return (
    <Field label={label} group>
      <Choices
        label={label}
        options={resolvers.map((id) => ({ id, label: t(`resolver.${id}`) }))}
        value={value}
        onChange={onChange}
      />
    </Field>
  );
}

/** Write down data of the case. */
export function DatumDialog({
  incident,
  title,
  fields,
  onClose,
}: Closes &
  Readonly<{
    incident: Pick<Card, "id">;
    title: string;
    fields: readonly { readonly key: string; label: string; value: string | null }[];
  }>) {
  const { t } = useText();
  const { send, act, isBusy } = useCaseOperations();
  const [values, setValues] = useState<Readonly<Record<string, string>>>(() =>
    Object.fromEntries(fields.map(({ key, value }) => [key, value ?? ""])),
  );
  const changed = fields.filter(({ key, value }) => values[key]?.trim() !== (value ?? ""));
  const submit = async () => {
    const isDone = await act(async () => {
      for (const { key } of changed) {
        const path = `${paths.incident(incident.id)}/data/${encodeURIComponent(key)}`;
        await send("PUT", path, { value: (values[key] ?? "").trim() || null });
      }
    });
    if (isDone) onClose();
  };
  return (
    <Dialog
      title={title}
      action={t("action.save")}
      disabled={isBusy || changed.length === 0}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      {fields.map(({ key, label }) => (
        <Field key={key} label={label}>
          <TextInput
            value={values[key] ?? ""}
            onChange={(value) => {
              setValues({ ...values, [key]: value });
            }}
          />
        </Field>
      ))}
    </Dialog>
  );
}

/** Create a cause of the catalog, or edit one. */
export function CauseDialog({
  cause,
  title: initialTitle = "",
  process: initialProcess,
  action,
  onSaved,
  onUse,
  onClose,
}: Closes &
  Readonly<{
    /** The one to edit. */
    cause?: CauseInfo;
    title?: string;
    process?: string;
    /** Text of the button. */
    action?: string;
    onSaved: (id: string) => void;
    /** Choose the one that already exists. */
    onUse?: (id: string) => void;
  }>) {
  const { i18n, t } = useText();
  const { processes, workday, terms: defaults } = useOptions();
  const { send, run, isBusy } = useCaseOperations();
  const { data } = useCauses();
  const [process, setProcess] = useState(
    cause?.process ?? initialProcess ?? processes[0]?.id ?? "",
  );
  const [title, setTitle] = useState(cause?.title ?? initialTitle);
  const [explanation, setExplanation] = useState(cause?.explanation ?? "");
  const [solution, setSolution] = useState(cause?.knownSolution ?? "");
  const [severity, setSeverity] = useState<Severity>(cause?.severity ?? "normal");
  const [resolver, setResolver] = useState<Resolver>(cause?.resolver ?? "support");
  const name = title.trim();
  const others = (data?.causes ?? []).filter(
    ({ id, process: own, unclassified }) => id !== cause?.id && own === process && !unclassified,
  );
  const similar = cause ? undefined : similarTo(name, others);
  const terms = severity === cause?.severity ? cause : defaults[severity];
  const submit = async () => {
    const fields = {
      title: name,
      explanation: explanation.trim() || null,
      severity,
      resolver,
      firstResponseMinutes: terms.firstResponseMinutes,
      solutionMinutes: terms.solutionMinutes,
      ...(cause ? { knownSolution: solution.trim() || null } : { process }),
    };
    const saved = await run(async () => {
      if (!cause) return send<{ id: string }>("POST", "/support/causes", fields);
      await send("PATCH", paths.cause(cause.id), fields);
      return { id: cause.id };
    });
    if (!saved) return;
    onClose();
    onSaved(saved.id);
  };
  return (
    <Dialog
      title={t(cause ? "cause.edit" : "cause.create")}
      sub={cause ? undefined : t("cause.nameHint")}
      wide={cause !== undefined}
      action={action ?? t(cause ? "action.save" : "cause.create")}
      disabled={isBusy || name.length < 4}
      note={cause && <span className="qbs-code">{t("cause.sameCode", { code: cause.code })}</span>}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <Field label={t("cause.name")}>
        <TextInput
          value={title}
          maxLength={120}
          placeholder={t("cause.nameExample")}
          onChange={setTitle}
        />
      </Field>
      {similar && (
        <p className="qbs-similar">
          <Copy {...line(15)} />
          <span>{t("cause.similar", { title: similar.title })}</span>
          <button
            type="button"
            className="qbs-link"
            onClick={() => {
              onClose();
              (onUse ?? onSaved)(similar.id);
            }}
          >
            {t("cause.useThat")}
          </button>
        </p>
      )}
      {!cause && processes.length > 1 && (
        <Field label={t("board.process")} group>
          {initialProcess === undefined ? (
            <Choices
              label={t("board.process")}
              options={processes.map(({ id, label }) => ({ id, label: i18n.text(label) }))}
              value={process}
              onChange={setProcess}
            />
          ) : (
            <span>{i18n.text(processes.find(({ id }) => id === process)?.label)}</span>
          )}
        </Field>
      )}
      <Field label={t("cause.when")}>
        <TextInput
          rows={2}
          maxLength={2000}
          value={explanation}
          placeholder={t("cause.whenExample")}
          onChange={setExplanation}
        />
      </Field>
      {cause && (
        <Field label={t("cause.solution")} hint={t("cause.solutionHint")}>
          <TextInput rows={4} value={solution} onChange={setSolution} />
        </Field>
      )}
      <Field
        label={t("cause.severity")}
        hint={t("cause.answerIn", { term: term(i18n, terms.firstResponseMinutes, workday) })}
        group
      >
        <Choices
          label={t("cause.severity")}
          options={severities.map((id) => ({ id, label: t(`severity.${id}`) }))}
          value={severity}
          onChange={setSeverity}
        />
      </Field>
      <ResolverField label={t("cause.resolver")} value={resolver} onChange={setResolver} />
    </Dialog>
  );
}

/** Join two causes that are the same. The code of the one that goes keeps working. */
export function MergeDialog({
  cause,
  onMerged,
  onClose,
}: Closes & Readonly<{ cause: CauseInfo; onMerged: (id: string) => void }>) {
  const { t } = useText();
  const { send, act, isBusy } = useCaseOperations();
  const [other, setOther] = useState<CauseInfo | null>(null);
  const [kept, setKept] = useState<string | null>(null);
  const name = useId();
  const stays = other && (kept === cause.id ? cause : other);
  const goes = other && (stays === cause ? other : cause);
  const submit = async () => {
    if (!stays || !goes) return;
    const path = `${paths.cause(goes.id)}/merge`;
    if (!(await act(() => send("POST", path, { into: stays.id })))) return;
    onClose();
    onMerged(stays.id);
  };
  return (
    <Dialog
      title={t("merge.title")}
      wide
      action={t("merge.action")}
      disabled={isBusy || !other}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <Field label={t("merge.with", { title: cause.title })} group>
        <CauseInput
          process={cause.process}
          only
          except={cause.id}
          value={other?.id ?? null}
          label={t("cause.choose")}
          text={other?.title ?? t("cause.choose")}
          onSelect={(chosen) => {
            setOther(chosen);
            setKept(chosen.id);
          }}
        />
      </Field>
      {other && stays && goes && (
        <>
          <h3 className="qbs-question">{t("merge.which")}</h3>
          <div className="qbs-versus" role="radiogroup" aria-label={t("merge.which")}>
            {[cause, other].map(({ id, title, code, counts, replies }) => (
              <label key={id}>
                <input
                  type="radio"
                  name={name}
                  checked={id === stays.id}
                  onChange={() => {
                    setKept(id);
                  }}
                />
                <b>{title}</b>
                <span className="qbs-code">{code}</span>
                <dl>
                  {(
                    [
                      ["causes.by.open", counts.open],
                      ["causes.by.recent", counts.recent],
                      ["cause.replies", replies.length],
                    ] as const
                  ).map(([label, count]) => (
                    <div key={label}>
                      <dt>{t(label)}</dt>
                      <dd>{count}</dd>
                    </div>
                  ))}
                </dl>
              </label>
            ))}
          </div>
          <ul className="qbs-outcome">
            {[
              t("merge.moves", { count: goes.counts.open, title: stays.title }),
              t("merge.adds", { count: cause.counts.recent + other.counts.recent }),
              t("merge.code", { code: goes.code }),
            ].map((text) => (
              <li key={text}>
                <Check {...line(14)} />
                {text}
              </li>
            ))}
          </ul>
        </>
      )}
    </Dialog>
  );
}

/** The last look before writing to several people. */
export function GroupDialog({
  preview: { recipients, excluded, sample },
  onSubmit,
  onClose,
}: Closes & Readonly<{ preview: ReplyPreview; onSubmit: () => void }>) {
  const { i18n, t } = useText();
  const reasonOf = useExclusionText();
  const count = recipients.length;
  const left = excluded.map((person) =>
    t("group.leftOne", {
      name: person.name ?? `#${String(person.number)}`,
      reason: i18n.lower(reasonOf(person)),
    }),
  );
  return (
    <Dialog
      title={t("group.confirm", { count })}
      sub={sample?.subject}
      action={t("group.send", { count })}
      disabled={count === 0}
      onSubmit={() => {
        onSubmit();
        onClose();
      }}
      onClose={onClose}
    >
      <ul className="qbs-recipients">
        {recipients.map(({ id, name, email }) => (
          <li key={id}>
            <b>{name ?? email}</b>
            {name && <span>{email}</span>}
          </li>
        ))}
      </ul>
      {left.length > 0 && (
        <p className="qbs-left-out">
          <Info {...line(15)} />
          {t("group.leftOut", { count: left.length, names: i18n.list(left) })}
        </p>
      )}
    </Dialog>
  );
}

/** Why a person would not get the message of a group. */
export function useExclusionText() {
  const { i18n, t } = useText();
  const { variables } = useOptions();
  return ({ reason, missing }: Pick<ReplyPreview["excluded"][number], "reason" | "missing">) =>
    t(`excluded.${reason}`, {
      names: i18n.list(
        missing.map((name) => i18n.text(variables.find(({ key }) => key === name)?.label) || name),
      ),
    });
}
