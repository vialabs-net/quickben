import { Badge, ButtonLink, Card, Table, Td, Th, Tr } from "@quickben/admin/ui";
import { getQuickben } from "@quickben/core";
import { getRequestContext } from "@quickben/next";

import { emailColor } from "../email";
import { getTemplatesPlugin, VERSIONS } from "../options";
import { canManage, getTemplate, getTemplateKinds, listTemplates } from "../service";

import {
  archiveAction,
  discardDraftAction,
  pdfAction,
  previewAction,
  publishAction,
  resetAction,
  restoreAction,
  saveDraftAction,
} from "./actions";
import { editorContent } from "./editor-content";
import { templatesMessages } from "./messages";
import { getTemplatesAdmin } from "./registry";
import { Heading, load, Notice } from "./shared";
import { TemplateWorkspace } from "./workspace";

import type { EmailEditorTools } from "../email/editor";
import type { ResolvedEmail } from "../kinds";
import type { TemplateSummary } from "../service";
import type { TemplatesT } from "./messages";
import type { AdminI18n, PageProps } from "@quickben/admin";
import type { Quickben, QuickbenConfig, RequestContext } from "@quickben/core";

/** Which kinds a page shows. It is also its path. */
type Section = "templates" | "emails";

function Status({
  summary,
  section,
  t,
}: Readonly<{ summary: TemplateSummary; section: Section; t: TemplatesT }>) {
  let published = <Badge>{t("status.notPublished")}</Badge>;
  if (summary.published) {
    published = (
      <Badge tone="green">{t("status.published", { number: summary.published.number })}</Badge>
    );
  } else if (summary.hasBase) {
    published = <Badge>{t(section === "emails" ? "status.original" : "status.base")}</Badge>;
  }
  return (
    <span className="qbt:flex qbt:flex-wrap qbt:gap-1">
      {published}
      {summary.draft ? (
        <Badge tone="amber">{t("status.draft", { number: summary.draft.number })}</Badge>
      ) : null}
    </span>
  );
}

function TemplateList({
  summaries,
  section,
  basePath,
  i18n,
}: Readonly<{
  summaries: TemplateSummary[];
  section: Section;
  basePath: string;
  i18n: AdminI18n;
}>) {
  const { t } = i18n.scope(templatesMessages);
  if (summaries.length === 0) return <Notice>{t("list.empty")}</Notice>;
  return (
    <Card className="qbt:overflow-hidden">
      <Table>
        <thead>
          <tr>
            <Th>{t(section === "emails" ? "list.email" : "list.document")}</Th>
            <Th>{t("list.status")}</Th>
            <Th>
              <span className="qbt:sr-only">{t("list.actions")}</span>
            </Th>
          </tr>
        </thead>
        <tbody>
          {summaries.map((summary) => {
            const label = i18n.text(summary.label);
            const description = i18n.text(summary.description);
            return (
              <Tr key={summary.kind}>
                <Td>
                  <p className="qbt:font-medium qbt:text-fg">{label}</p>
                  {description ? (
                    <p className="qbt:text-xs qbt:text-fg-muted">{description}</p>
                  ) : null}
                </Td>
                <Td>
                  <Status summary={summary} section={section} t={t} />
                </Td>
                <Td className="qbt:text-right">
                  <ButtonLink
                    href={`${basePath}/${section}/${summary.kind}`}
                    variant="secondary"
                    size="sm"
                    aria-label={t("list.editLabel", { label })}
                  >
                    {t("list.edit")}
                  </ButtonLink>
                </Td>
              </Tr>
            );
          })}
        </tbody>
      </Table>
    </Card>
  );
}

const kindsOf = (qb: Quickben, section: Section) =>
  getTemplateKinds(qb).filter(({ email }) => (email !== null) === (section === "emails"));

const toolsOf = ({ variables, brand }: ResolvedEmail): EmailEditorTools => ({
  variables: variables
    .filter(({ type }) => type !== "link")
    .map(({ name, label }) => ({ key: name, label })),
  links: variables
    .filter(({ type }) => type === "link")
    .map(({ name, label }) => ({ label, url: `{{${name}}}` })),
  brand: { name: brand.name, color: emailColor(brand) },
});

async function editorPage({
  qb,
  ctx,
  kind,
  section,
  basePath,
  actionKey,
  i18n,
}: Readonly<{
  qb: Quickben;
  ctx: RequestContext;
  kind: string;
  section: Section;
  basePath: string;
  actionKey: string;
  i18n: AdminI18n;
}>) {
  const { t } = i18n.scope(templatesMessages);
  const known = kindsOf(qb, section).find((k) => k.kind === kind);
  const back = `${basePath}/${section}`;
  if (!known) {
    return (
      <>
        <Heading title={t("editor.unknownTitle")} />
        <Notice>{t("editor.unknownKind", { kind })}</Notice>
      </>
    );
  }
  const loaded = await load(async () => ({
    detail: await getTemplate(qb, kind, ctx),
    canEdit: await canManage(qb, VERSIONS, ctx),
  }));
  const label = i18n.text(known.label);
  if (!loaded.value) {
    return (
      <>
        <Heading title={label} />
        <Notice>{t(`error.${loaded.code}`)}</Notice>
      </>
    );
  }
  const { detail, canEdit } = loaded.value;
  const bind = <A extends unknown[], R>(action: (key: string, kind: string, ...args: A) => R) =>
    action.bind(null, actionKey, kind);
  return (
    <TemplateWorkspace
      kind={kind}
      label={label}
      back={back}
      catalog={[...known.catalog]}
      email={known.email && toolsOf(known.email)}
      testUrl={`${getTemplatesAdmin(actionKey)?.apiUrl ?? ""}/email-templates/${kind}/test`}
      initialContent={
        editorContent(qb, detail) ?? { type: "doc", content: [{ type: "paragraph" }] }
      }
      draft={detail.draft ? { number: detail.draft.number } : null}
      published={detail.published ? { number: detail.published.number } : null}
      versions={detail.versions}
      canEdit={canEdit}
      hasPdf={getTemplatesPlugin(qb).pdf !== null}
      actions={{
        save: bind(saveDraftAction),
        publish: bind(publishAction),
        discard: bind(discardDraftAction),
        archive: bind(archiveAction),
        reset: bind(resetAction),
        restore: bind(restoreAction),
        preview: bind(previewAction),
        pdf: bind(pdfAction),
      }}
    />
  );
}

/** Build the page of the documents or the emails: the list, and the editor at `<section>/<kind>`. */
export function createTemplatesPage(config: QuickbenConfig, key: string, section: Section) {
  return async function TemplatesPage({ segments, basePath, i18n }: Readonly<PageProps>) {
    const { t } = i18n.scope(templatesMessages);
    const qb = await getQuickben(config);
    const ctx = await getRequestContext(config);
    const kind = segments[0];
    if (kind !== undefined) {
      return editorPage({ qb, ctx, kind, section, basePath, actionKey: key, i18n });
    }
    const kinds = new Set(kindsOf(qb, section).map((entry) => entry.kind));
    const loaded = await load(() => listTemplates(qb, ctx));
    const isEmails = section === "emails";
    return (
      <>
        <Heading
          title={t(isEmails ? "list.emails" : "list.title")}
          description={t(isEmails ? "list.emailsDescription" : "list.description")}
        />
        {loaded.value ? (
          <TemplateList
            summaries={loaded.value.filter((summary) => kinds.has(summary.kind))}
            section={section}
            basePath={basePath}
            i18n={i18n}
          />
        ) : (
          <Notice>{t(`error.${loaded.code}`)}</Notice>
        )}
      </>
    );
  };
}
