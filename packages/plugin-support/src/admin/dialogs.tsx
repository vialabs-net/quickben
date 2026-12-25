"use client";

import { Check, CircleAlert, Copy, Info } from "lucide-react";
import { useId, useState } from "react";
import useSWR from "swr";

import { paths, useCause, useCauses } from "./api";
import { CauseInput } from "./cause-picker";
import { useGo, useOptions, useSupport, useText } from "./context";
import { firstName, term } from "./format";
import { line } from "./icons";
import { useCaseOperations } from "./operations";
import { Avatar, Choices, Dialog, Field } from "./parts";
import { similarTo } from "./search";

import type { Resolver, Severity } from "../process";
import type { Card, CauseInfo, IncidentDetail, PersonMatches, ReplyPreview } from "../schemas";

type Closes = Readonly<{ onClose: () => void }>;

const OTHER = "";
const MAX_SOLUTIONS = 5;

/** Close a case and learn from it: its cause and what solved it. */
export function ResolveDialog({
  card,
  onClose,
}: Closes & Readonly<{ card: Pick<Card, "id" | "name" | "process" | "step" | "cause"> }>) {
  const { t } = useText();
  const { notify } = useSupport();
  const { send, run, isBusy } = useCaseOperations();
  const name = useId();
  const [cause, setCause] = useState(card.cause.unclassified ? null : card.cause.id);
  const [choice, setChoice] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [isLearning, setLearning] = useState(true);
  const { data: detail } = useCause(cause);
  const solutions = (detail?.solutions ?? []).slice(0, MAX_SOLUTIONS);
  const isOther = choice === OTHER || solutions.length === 0;
  const reason = isOther ? text.trim() : (choice ?? "");
  const submit = async () => {
    const isDone = await run(async () => {
      const path = paths.incident(card.id);
      if (cause !== null && (cause !== card.cause.id || !card.cause.confirmed)) {
        await send("PUT", `${path}/cause`, { cause });
      }
      await send("POST", `${path}/resolve`, { reason });
      if (isOther && isLearning && detail) {
        const knownSolution = [detail.knownSolution, reason].filter(Boolean).join("\n");
        await send("PATCH", paths.cause(detail.id), { knownSolution });
      }
      return true;
    });
    if (!isDone) return;
    notify({ text: t("notice.resolved", { person: card.name ?? t("case.anonymous") }) });
    onClose();
  };
  return (
    <Dialog
      title={t("resolve.title")}
      sub={card.name}
      action={t("action.resolve")}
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
        <legend>{t("resolve.what")}</legend>
        {solutions.map(({ text: solution, count }) => (
          <label key={solution} className="qbs-radio">
            <input
              type="radio"
              name={name}
              checked={choice === solution}
              onChange={() => {
                setChoice(solution);
              }}
            />
            <span>{solution}</span>
            <span className="qbs-end qbs-num">{t("count.times", { count })}</span>
          </label>
        ))}
        {solutions.length > 0 && (
          <label className="qbs-radio">
            <input
              type="radio"
              name={name}
              checked={choice === OTHER}
              onChange={() => {
                setChoice(OTHER);
              }}
            />
            <span>{t("resolve.other")}</span>
          </label>
        )}
        {isOther && (
          <>
            <input
              className="qbs-input"
              value={text}
              maxLength={500}
              placeholder={t("resolve.example")}
              aria-label={t("resolve.sentence")}
              onChange={(event) => {
                setText(event.currentTarget.value);
              }}
            />
            <label className="qbs-check">
              <input
                type="checkbox"
                checked={isLearning}
                onChange={(event) => {
                  setLearning(event.currentTarget.checked);
                }}
              />
              <span>{t("resolve.learn")}</span>
            </label>
          </>
        )}
      </fieldset>
    </Dialog>
  );
}

export function ReopenDialog({
  card,
  onClose,
}: Closes & Readonly<{ card: Pick<Card, "id" | "name"> }>) {
  const { t } = useText();
  const { notify } = useSupport();
  const { send, run, isBusy } = useCaseOperations();
  const [reason, setReason] = useState("");
  const submit = async () => {
    const path = `${paths.incident(card.id)}/reopen`;
    const isDone = await run(async () => {
      await send("POST", path, { reason: reason.trim() });
      return true;
    });
    if (!isDone) return;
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
        <input
          className="qbs-input"
          value={reason}
          maxLength={500}
          placeholder={t("reopen.example")}
          onChange={(event) => {
            setReason(event.currentTarget.value);
          }}
        />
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
        <Field label={t("new.person")} hint={t("new.personHint")}>
          <input
            className="qbs-input"
            value={person ? (person.name ?? person.detail ?? "") : search}
            placeholder={t("new.personExample")}
            autoComplete="off"
            onChange={(event) => {
              setPerson(null);
              setSearch(event.currentTarget.value);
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
        <textarea
          className="qbs-input"
          rows={3}
          maxLength={5000}
          value={summary}
          placeholder={t("new.storyExample")}
          onChange={(event) => {
            setSummary(event.currentTarget.value);
          }}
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
  incident,
  onClose,
}: Closes & Readonly<{ incident: IncidentDetail }>) {
  const { t } = useText();
  const { notify } = useSupport();
  const { send, run, isBusy } = useCaseOperations();
  const { failed, id } = incident;
  const wrong = failed?.recipient ?? null;
  const [email, setEmail] = useState(incident.email ?? "");
  const [requestKey] = useState(() => crypto.randomUUID());
  const value = email.trim();
  const isAgain = failed !== null && failed.channel === "email";
  const submit = async () => {
    const path = paths.incident(id);
    const isDone = await run(async () => {
      await send("PUT", `${path}/contact`, { email: value });
      if (!isAgain) return true;
      const { channel, subject, body, reply, requests } = failed;
      const again = { channel, subject, body, requests, requestKey };
      const { error } = await send<{ error: string | null }>("POST", `${path}/replies`, {
        ...again,
        ...(reply ? { reply } : {}),
      });
      return error === null;
    });
    if (isDone === undefined) return;
    if (!isDone) notify({ text: t("notice.failedAgain"), tone: "bad" });
    else notify({ text: t(isAgain ? "notice.sentAgain" : "notice.contactSaved") });
    onClose();
  };
  return (
    <Dialog
      title={t(incident.email ? "contact.correct" : "contact.add")}
      sub={isAgain && wrong ? t("contact.wrong", { email: wrong }) : t("contact.where")}
      action={t(isAgain ? "contact.saveAndSend" : "action.save")}
      disabled={isBusy || !looksLikeEmail(value) || value === incident.email}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <Field label={t("contact.email")}>
        <input
          className="qbs-input"
          type="email"
          value={email}
          placeholder={t("contact.example")}
          onChange={(event) => {
            setEmail(event.currentTarget.value);
          }}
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
  const { send, run, isBusy } = useCaseOperations();
  const [resolver, setResolver] = useState<Resolver>(
    incident.resolver === "support" ? "development" : "support",
  );
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const submit = async () => {
    const isDone = await run(async () => {
      await send("POST", `${paths.incident(incident.id)}/handoff`, {
        resolver,
        note: note.trim(),
        ...(name.trim() && resolver !== "support" ? { name: name.trim() } : {}),
      });
      return true;
    });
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
      <Field label={t("handoff.who")} group>
        <Choices
          label={t("handoff.who")}
          options={(["support", "development", "provider"] as const).map((id) => ({
            id,
            label: t(`resolver.${id}`),
          }))}
          value={resolver}
          onChange={setResolver}
        />
      </Field>
      {resolver !== "support" && (
        <Field label={t("handoff.name")} hint={t("optional")}>
          <input
            className="qbs-input"
            value={name}
            maxLength={120}
            onChange={(event) => {
              setName(event.currentTarget.value);
            }}
          />
        </Field>
      )}
      <Field label={t("handoff.note")}>
        <textarea
          className="qbs-input"
          rows={3}
          maxLength={5000}
          value={note}
          placeholder={t("handoff.noteExample")}
          onChange={(event) => {
            setNote(event.currentTarget.value);
          }}
        />
      </Field>
    </Dialog>
  );
}

/** Write down a datum of the case. */
export function DatumDialog({
  incident,
  datum,
  onClose,
}: Closes & Readonly<{ incident: IncidentDetail; datum: IncidentDetail["data"][number] }>) {
  const { i18n, t } = useText();
  const { data } = useOptions();
  const { send, run, isBusy } = useCaseOperations();
  const [value, setValue] = useState(datum.value ?? "");
  const label = i18n.text(data.find(({ key }) => key === datum.key)?.label) || datum.key;
  const submit = async () => {
    const path = `${paths.incident(incident.id)}/data/${encodeURIComponent(datum.key)}`;
    const isDone = await run(async () => {
      await send("PUT", path, { value: value.trim() || null });
      return true;
    });
    if (isDone) onClose();
  };
  return (
    <Dialog
      title={label}
      action={t("action.save")}
      disabled={isBusy || value.trim() === (datum.value ?? "")}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <Field label={t("datum.value")}>
        <input
          className="qbs-input"
          value={value}
          maxLength={500}
          onChange={(event) => {
            setValue(event.currentTarget.value);
          }}
        />
      </Field>
    </Dialog>
  );
}

const DEFAULTS = {
  low: { firstResponseMinutes: 8 * 60, solutionMinutes: 48 * 60 },
  normal: { firstResponseMinutes: 4 * 60, solutionMinutes: 24 * 60 },
  high: { firstResponseMinutes: 60, solutionMinutes: 8 * 60 },
} as const satisfies Record<Severity, unknown>;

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
  const { processes, workday } = useOptions();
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
  const terms = severity === cause?.severity ? cause : DEFAULTS[severity];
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
        <input
          className="qbs-input"
          value={title}
          maxLength={120}
          placeholder={t("cause.nameExample")}
          onChange={(event) => {
            setTitle(event.currentTarget.value);
          }}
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
        <textarea
          className="qbs-input"
          rows={2}
          maxLength={2000}
          value={explanation}
          placeholder={t("cause.whenExample")}
          onChange={(event) => {
            setExplanation(event.currentTarget.value);
          }}
        />
      </Field>
      {cause && (
        <Field label={t("cause.solution")} hint={t("cause.solutionHint")}>
          <textarea
            className="qbs-input"
            rows={4}
            maxLength={5000}
            value={solution}
            onChange={(event) => {
              setSolution(event.currentTarget.value);
            }}
          />
        </Field>
      )}
      <Field
        label={t("cause.severity")}
        hint={t("cause.answerIn", { term: term(i18n, terms.firstResponseMinutes, workday) })}
        group
      >
        <Choices
          label={t("cause.severity")}
          options={(["low", "normal", "high"] as const).map((id) => ({
            id,
            label: t(`severity.${id}`),
          }))}
          value={severity}
          onChange={setSeverity}
        />
      </Field>
      <Field label={t("cause.resolver")} group>
        <Choices
          label={t("cause.resolver")}
          options={(["support", "development", "provider"] as const).map((id) => ({
            id,
            label: t(`resolver.${id}`),
          }))}
          value={resolver}
          onChange={setResolver}
        />
      </Field>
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
  const { send, run, isBusy } = useCaseOperations();
  const [other, setOther] = useState<CauseInfo | null>(null);
  const [kept, setKept] = useState<string | null>(null);
  const name = useId();
  const stays = other && (kept === cause.id ? cause : other);
  const goes = other && (stays === cause ? other : cause);
  const submit = async () => {
    if (!stays || !goes) return;
    const isDone = await run(async () => {
      await send("POST", `${paths.cause(goes.id)}/merge`, { into: stays.id });
      return true;
    });
    if (!isDone) return;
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
                  <div>
                    <dt>{t("causes.open")}</dt>
                    <dd>{counts.open}</dd>
                  </div>
                  <div>
                    <dt>{t("causes.recent")}</dt>
                    <dd>{counts.recent}</dd>
                  </div>
                  <div>
                    <dt>{t("causes.replies")}</dt>
                    <dd>{replies.length}</dd>
                  </div>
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
  preview,
  subject,
  isBusy,
  onSubmit,
  onClose,
}: Closes &
  Readonly<{
    preview: Pick<ReplyPreview, "recipients" | "excluded">;
    subject: string;
    isBusy: boolean;
    onSubmit: () => void;
  }>) {
  const { i18n, t } = useText();
  const { recipients, excluded } = preview;
  const count = recipients.length;
  const left = excluded.map(({ name, number, reason }) =>
    t("group.leftOne", { name: name ?? `#${String(number)}`, reason: t(`excluded.${reason}`) }),
  );
  return (
    <Dialog
      title={t("group.confirm", { count })}
      sub={t("group.confirmSub", { subject })}
      action={t("group.send", { count })}
      disabled={isBusy || count === 0}
      onSubmit={onSubmit}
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
      {count === 0 && (
        <p className="qbs-left-out" data-tone="bad">
          <CircleAlert {...line(15)} />
          {t("group.nobody")}
        </p>
      )}
    </Dialog>
  );
}
