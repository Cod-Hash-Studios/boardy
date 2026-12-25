import { useTranslations } from "next-intl";
import { Swatch } from "@/components/swatch";

/** What a token was worth and what it is, `null` where it was or is nothing. */
export function TokenChange({
  before,
  after,
  colorOf = () => undefined,
}: {
  before: string | null;
  after: string | null;
  /** The colour a value is, drawn before it. */
  colorOf?: (value: string) => string | undefined;
}) {
  const t = useTranslations("design.dev.delivery");
  return (
    <span className="flex flex-wrap items-baseline gap-x-2 type-code wrap-anywhere">
      {before !== null && (
        <del className="text-muted-foreground">
          <span className="sr-only">{t("before")} </span>
          <Colored color={colorOf(before)}>{before}</Colored>
        </del>
      )}
      {after === null ? (
        <span className="text-muted-foreground">{t("tokenGone")}</span>
      ) : (
        <ins className="no-underline">
          <span className="sr-only">{t("after")} </span>
          <Colored color={colorOf(after)}>{after}</Colored>
        </ins>
      )}
    </span>
  );
}

/** A value after the colour it is, when it is one: in the line, so that a value gone is struck through. */
export function Colored({ color, children }: { color: string | undefined; children: string }) {
  return (
    <>
      {color ? <Swatch color={color} round className="mr-1 inline-block size-3" /> : null}
      {children}
    </>
  );
}
