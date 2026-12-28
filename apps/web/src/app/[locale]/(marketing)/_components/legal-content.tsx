import { LIMITS } from "@app/types";
import { useTranslations } from "next-intl";
import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { STORAGES, UNWALKED_STORAGES } from "@/legal/storages";
import {
  COUNTRIES,
  type Country,
  type LegalFacts,
  NOT_USED,
  type Placeholder,
  type Processor,
  type Terms,
} from "@/legal/types";
import { LegalToc } from "./legal-toc";

// Each legal page renders from the facts it is handed, so a test can pass its own.
// Rendered on the server; the table of contents alone is a client island, for the part being read.

interface SectionProps {
  title: string;
  children: ReactNode;
  /** Given by `Sections`: the anchor the table of contents links, and the section's place. */
  id?: string;
  index?: number;
}

function Section({ title, children, id, index }: SectionProps) {
  return (
    <section id={id} className="flex scroll-mt-(--spacing-section) flex-col gap-(--spacing-stack)">
      <div className="flex flex-col gap-1">
        {index === undefined ? null : (
          <p aria-hidden="true" className="type-caption text-muted-foreground">
            {String(index + 1).padStart(2, "0")}
          </p>
        )}
        <h2 className="type-title">{title}</h2>
      </div>
      {children}
    </section>
  );
}

/**
 * A legal page's sections beside the table of contents that lists them: the titles are read
 * from the `Section`s it is given, so the list cannot name a section the page does not hold.
 */
function Sections({ children }: { children: ReactNode }) {
  const t = useTranslations("legal.toc");
  const sections = Children.toArray(children).filter(
    (child): child is ReactElement<SectionProps> => isValidElement(child) && child.type === Section,
  );
  const items = sections.map((section, index) => ({
    id: `section-${index + 1}`,
    title: section.props.title,
  }));
  return (
    <div className="flex flex-col gap-(--spacing-section) lg:flex-row lg:gap-16">
      <LegalToc label={t("label")} items={items} />
      <div className="flex min-w-0 max-w-(--container-reading) flex-1 flex-col gap-12">
        {sections.map((section, index) => cloneElement(section, { id: items[index]?.id, index }))}
      </div>
    </div>
  );
}

/** A legal page's text with no sections to list, at the reading width. */
export function LegalText({ children }: { children: ReactNode }) {
  return (
    <div className="flex max-w-(--container-reading) flex-col gap-(--spacing-section)">
      {children}
    </div>
  );
}

const isCountry = (value: string): value is Country =>
  (COUNTRIES as readonly string[]).includes(value);

function useCountryName(): (value: Country | Placeholder) => string {
  const t = useTranslations("legal.countries");
  return (value) => (isCountry(value) ? t(value) : value);
}

export function LegalNotice({ facts }: { facts: LegalFacts }) {
  const t = useTranslations("legal.notice");
  const country = useCountryName();
  const { publisher, host } = facts;
  const rows = (entries: [string, string][]) => (
    <dl className="grid gap-x-(--spacing-section) gap-y-2 sm:grid-cols-[auto_1fr]">
      {entries.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="type-body-strong">{label}</dt>
          <dd className="type-body">{value}</dd>
        </div>
      ))}
    </dl>
  );
  return (
    <Sections>
      <Section title={t("publisher")}>
        {rows([
          [t("fields.name"), publisher.name],
          [t("fields.legalForm"), publisher.legalForm],
          [t("fields.address"), publisher.address],
          [t("fields.registration"), publisher.registration],
          [t("fields.vat"), publisher.vat],
          [t("fields.director"), publisher.director],
          [t("fields.email"), publisher.email],
        ])}
      </Section>
      <Section title={t("host")}>
        {rows([
          [t("fields.name"), host.name],
          [t("fields.address"), host.address],
          [t("fields.country"), country(host.country)],
        ])}
      </Section>
      <Section title={t("software.title")}>
        <p className="type-body">
          {t.rich("software.body", {
            notices: (words) => (
              <a className="underline underline-offset-4" href="/licences.txt">
                {words}
              </a>
            ),
          })}
        </p>
      </Section>
    </Sections>
  );
}

/** A line of the processors' list; the host's has no retention of its own. */
type Listed = Omit<Processor, "retentionDays"> & Partial<Pick<Processor, "retentionDays">>;

export function Privacy({
  facts,
  hostsAgents,
}: {
  facts: LegalFacts;
  /** Whether this server runs the agent a person plugs in from the browser (HST-01). */
  hostsAgents: boolean;
}) {
  const t = useTranslations("legal");
  const country = useCountryName();
  const { publisher, host } = facts;
  const processors = Object.values(facts.processors).filter((entry) => entry !== NOT_USED);
  // The host keeps the account's data while it lives; its logs and backups are `retention`'s.
  const hosting: Listed = { name: host.name, purpose: "hosting", countries: [host.country] };
  const period = (days: number | Placeholder) =>
    typeof days === "number" ? t("privacy.retention.days", { count: days }) : days;
  return (
    <Sections>
      <Section title={t("privacy.controller.title")}>
        <p className="type-body">
          {t("privacy.controller.body", { name: publisher.name, email: publisher.email })}
        </p>
      </Section>
      <Section title={t("privacy.data.title")}>
        <ul className="type-body flex list-disc flex-col gap-2 ps-5">
          <li>{t("privacy.data.account")}</li>
          <li>{t("privacy.data.signIn")}</li>
          {facts.processors.fcm === NOT_USED ? null : <li>{t("privacy.data.push")}</li>}
          <li>{t("privacy.data.content")}</li>
          {hostsAgents ? <li>{t("privacy.data.hosted")}</li> : null}
          <li>{t("privacy.data.errors")}</li>
          <li>{t("privacy.data.analytics")}</li>
          <li>{t("privacy.data.audience")}</li>
          <li>{t("privacy.data.activity", { email: publisher.email })}</li>
        </ul>
      </Section>
      <Section title={t("privacy.recipients.title")}>
        <p className="type-body">{t("privacy.recipients.intro")}</p>
        <p className="type-body">{t("privacy.recipients.admins")}</p>
        <ul className="flex flex-col gap-(--spacing-stack)">
          {[hosting, ...processors].map((entry) =>
            typeof entry === "string" ? (
              <li key={entry} className="type-body">
                {entry}
              </li>
            ) : (
              <li key={`${entry.name}-${entry.purpose}`} className="flex flex-col">
                <span className="type-body-strong">{entry.name}</span>
                <span className="type-body">{t(`purposes.${entry.purpose}`)}</span>
                <span className="type-caption text-muted-foreground">
                  {entry.countries.map(country).join(", ")}
                </span>
                {entry.retentionDays === undefined ? null : (
                  <span className="type-caption text-muted-foreground">
                    {t("privacy.recipients.kept", { period: period(entry.retentionDays) })}
                  </span>
                )}
              </li>
            ),
          )}
        </ul>
      </Section>
      <Section title={t("privacy.retention.title")}>
        <p className="type-body">{t("privacy.retention.account")}</p>
        {hostsAgents ? <p className="type-body">{t("privacy.retention.hosted")}</p> : null}
        <p className="type-body">
          {t("privacy.retention.invitation", { days: LIMITS.invitationRetentionDays })}
        </p>
        <p className="type-body">{t("privacy.retention.audit")}</p>
        <p className="type-body">
          {t("privacy.retention.audience", { months: LIMITS.statsKeptMonths })}
        </p>
        <p className="type-body">
          {t("privacy.retention.activity", { months: LIMITS.statsKeptMonths })}
        </p>
        <p className="type-body">
          {t("privacy.retention.notifications", { days: LIMITS.notificationRetentionDays })}
        </p>
        <p className="type-body">
          {t("privacy.retention.ai", { days: LIMITS.aiProposalKeptDays })}
        </p>
        <p className="type-body">
          {t("privacy.retention.logs", { period: period(facts.retention.logsDays) })}
        </p>
        <p className="type-body">
          {t("privacy.retention.backups", { period: period(facts.retention.backupsDays) })}
        </p>
      </Section>
      <Section title={t("privacy.rights.title")}>
        <p className="type-body">{t("privacy.rights.body", { email: publisher.email })}</p>
      </Section>
    </Sections>
  );
}

export function TermsOfUse({ terms }: { terms: Terms }) {
  return (
    <Sections>
      {terms.map((section) => (
        <Section key={section.heading} title={section.heading}>
          {section.paragraphs.map((paragraph) => (
            <p key={paragraph} className="type-body">
              {paragraph}
            </p>
          ))}
        </Section>
      ))}
    </Sections>
  );
}

export function DeleteAccount({ facts }: { facts: LegalFacts }) {
  const t = useTranslations("legal.deleteAccount");
  return (
    <Sections>
      <Section title={t("how.title")}>
        <p className="type-body">{t("how.steps", { hours: LIMITS.accountDeletionHours })}</p>
        <p className="type-body">{t("how.soleOwner")}</p>
        <div>
          <Link href="/settings/profile" className={buttonVariants({ variant: "outline" })}>
            {t("how.openAccount")}
          </Link>
        </div>
      </Section>
      <Section title={t("what.title")}>
        <p className="type-body">{t("what.erased")}</p>
        <p className="type-body">{t("what.kept")}</p>
      </Section>
      <Section title={t("contact.title")}>
        <p className="type-body">{t("contact.body", { email: facts.publisher.email })}</p>
      </Section>
    </Sections>
  );
}

export function Cookies() {
  const t = useTranslations("legal.cookies");
  return (
    <LegalText>
      <p className="type-body">{t("intro")}</p>
      <ul className="flex flex-col gap-(--spacing-stack)">
        {[...STORAGES, ...UNWALKED_STORAGES].map((storage) => (
          <li key={storage.name} className="flex flex-col">
            <code className="type-code">{storage.name}</code>
            <span className="type-body">{t(`purposes.${storage.id}`)}</span>
            <span className="type-caption text-muted-foreground">
              {storage.kinds.map((kind) => t(`kinds.${kind}`)).join(", ")}
            </span>
          </li>
        ))}
      </ul>
    </LegalText>
  );
}

export function LegalFrame({
  title,
  header,
  children,
}: {
  title: string;
  header: ReactNode;
  children: ReactNode;
}) {
  return (
    <main className="mx-auto flex min-h-screen max-w-6xl flex-col gap-(--spacing-section) px-(--spacing-page) py-10">
      {header}
      <article className="flex flex-col gap-(--spacing-section)">
        <h1 className="type-display">{title}</h1>
        {children}
      </article>
    </main>
  );
}
