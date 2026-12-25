"use client";

import { ChevronRight, Trash2 } from "lucide-react";
import { useState } from "react";

import { isEmptyDocument } from "../message";

import { paths, useBoard, useCause } from "./api";
import { CauseCrumbs, CauseState } from "./cause-page";
import { Sheet } from "./composer";
import { Go, useGo, useOptions, usePreference, useSupport, useText } from "./context";
import { firstName } from "./format";
import { startFrom } from "./message";
import { useCaseOperations } from "./operations";
import { ActionButton } from "./parts";
import { DeviceSwitch, PreviewFrame, usePreview } from "./preview";

import type { CauseDetail } from "../schemas";
import type { Device } from "./preview";

const withoutUses = ({ id, name, subject, body }: CauseDetail["replies"][number]) => ({
  id,
  name,
  subject,
  body,
});

function ReplyForm({ cause, id }: Readonly<{ cause: CauseDetail; id: string | null }>) {
  const { t } = useText();
  const { channels } = useOptions();
  const { notify } = useSupport();
  const go = useGo();
  const { send, run, isBusy } = useCaseOperations();
  const [device, setDevice] = usePreference<Device>("device", ["phone", "computer"]);
  const existing = cause.replies.find((reply) => reply.id === id);
  const channel = channels.find(({ format }) => format === "email")?.id ?? "";
  const [name, setName] = useState(existing?.name ?? "");
  const [written, setWritten] = useState(() => startFrom(channel, existing));
  const [isUnfinished, setUnfinished] = useState(false);
  const [isChanged, setChanged] = useState(false);
  const cards = useBoard().data?.incidents ?? [];
  const sample =
    cards.find((card) => card.cause.id === cause.id) ??
    cards.find((card) => card.process === cause.process);
  const { subject, body } = written;
  const { preview, isBroken } = usePreview(
    sample && channel ? { channel, subject, body, incidents: [sample.id] } : null,
  );
  const back = `/causes/${cause.id}`;
  const others = cause.replies.filter((reply) => reply.id !== id).map(withoutUses);
  const isReady =
    name.trim() !== "" && subject.trim() !== "" && !isEmptyDocument(body) && !isUnfinished;
  const save = async (replies: readonly object[], text: string) => {
    const isDone = await run(async () => {
      await send("PATCH", paths.cause(cause.id), { replies });
      return true;
    });
    if (!isDone) return;
    notify({ text });
    go(back);
  };
  const saved = {
    ...(id === null ? {} : { id }),
    name: name.trim(),
    subject: subject.trim(),
    body,
  };
  const submit = () =>
    void save(
      existing
        ? cause.replies.map((reply) => (reply.id === id ? saved : withoutUses(reply)))
        : [...others, saved],
      t("notice.replySaved"),
    );
  return (
    <>
      <header className="qbs-page-head">
        <CauseCrumbs>
          <ChevronRight size={13} aria-hidden="true" />
          <Go to={back} className="qbs-crumb-link qbs-cut">
            {cause.title}
          </Go>
        </CauseCrumbs>
        <div className="qbs-title">
          <input
            className="qbs-name-input"
            value={name}
            maxLength={80}
            placeholder={t("reply.name")}
            aria-label={t("reply.name")}
            onChange={(event) => {
              setName(event.currentTarget.value);
              setChanged(true);
            }}
          />
          <span className="qbs-end" />
          {existing && (
            <ActionButton
              look="danger"
              icon={Trash2}
              disabled={isBusy}
              onClick={() => void save(others, t("notice.replyDeleted"))}
            >
              {t("action.delete")}
            </ActionButton>
          )}
          <Go to={back} className="qbs-btn qbs-ghost">
            {t("action.cancel")}
          </Go>
          <ActionButton look="primary" disabled={isBusy || !isReady || !isChanged} onClick={submit}>
            {t("action.save")}
          </ActionButton>
        </div>
        <p className="qbs-what">{t("reply.what")}</p>
      </header>
      <div className="qbs-case" data-part="reply" data-wide>
        <section className="qbs-main" aria-label={t("composer.body")}>
          <div className="qbs-composer" data-channel="email">
            <Sheet
              written={written}
              version={id ?? "new"}
              values={null}
              onChange={(change, unfinished) => {
                setWritten({ ...written, ...change });
                if (unfinished !== undefined) setUnfinished(unfinished);
                setChanged(true);
              }}
            />
          </div>
        </section>
        <aside className="qbs-side" aria-label={t("preview.title")}>
          <div className="qbs-side-head">
            <h2>
              {sample
                ? t("reply.preview", { person: firstName(sample.name) || t("case.thisPerson") })
                : t("preview.title")}
            </h2>
            <span className="qbs-end" />
            <DeviceSwitch value={device} onChange={setDevice} />
          </div>
          <div className="qbs-preview">
            {sample ? (
              <PreviewFrame preview={preview} isBroken={isBroken} device={device} />
            ) : (
              <p className="qbs-hint">{t("reply.noSample")}</p>
            )}
          </div>
        </aside>
      </div>
    </>
  );
}

/** A saved reply of a cause: support starts from it when a new case arrives. */
export function ReplyPage({ cause: id, reply }: Readonly<{ cause: string; reply: string }>) {
  const { data: cause, error } = useCause(id);
  if (!cause) return <CauseState {...(error ? { status: error.status } : {})} />;
  const isNew = reply === "new";
  const isGone = !isNew && !cause.replies.some((entry) => entry.id === reply);
  if (isGone) return <CauseState status={404} />;
  return <ReplyForm key={reply} cause={cause} id={isNew ? null : reply} />;
}
