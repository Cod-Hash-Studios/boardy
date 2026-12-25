import type { ReactNode } from "react";

/** A setting's row: its label and help on one side, its control on the other, stacked on a phone. */
export const SETTING_ROW =
  "grid gap-(--spacing-field) md:grid-cols-setting md:items-center md:gap-(--spacing-card)";

/**
 * One setting that is no form field — a choice saved as it changes, an act
 * behind a confirmation. Its label is the `id` a control names itself by
 * (`aria-labelledby`). A form's field takes `FormField`'s `orientation="row"`.
 */
export function SettingRow({
  id,
  label,
  help,
  children,
}: {
  id: string;
  label: ReactNode;
  help?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={SETTING_ROW}>
      <div className="flex flex-col">
        <p id={id} className="type-body-strong">
          {label}
        </p>
        {help ? <p className="type-body text-muted-foreground">{help}</p> : null}
      </div>
      <div className="flex min-w-0 md:justify-end">{children}</div>
    </div>
  );
}

/**
 * Rows that belong together under a small title, on a fill a step off the
 * surface: spacing and the fill set them apart, never a line.
 */
export function SettingsGroup({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-(--spacing-stack)">
      <div className="flex flex-wrap items-center justify-between gap-(--spacing-field)">
        <h2 className="type-heading">{title}</h2>
        {action}
      </div>
      <div className="flex flex-col gap-(--spacing-form) rounded-surface bg-card p-4">
        {children}
      </div>
    </section>
  );
}
