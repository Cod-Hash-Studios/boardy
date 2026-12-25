"use client";

import { themeNameSchema } from "@app/types/modules/design/inputs";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { typedName } from "../survey-lines";
import { Labelled } from "./setting-fields";

/** A theme named, and the one it starts from: the same look, until its values change (DSG-19). */
export function NewTheme({
  themes,
  from: first,
  pending,
  onAdd,
  onCancel,
}: {
  themes: readonly string[];
  /** The one open, `null` for the values every theme starts from. */
  from: string | null;
  pending: boolean;
  onAdd: (name: string, from: string | null) => Promise<void>;
  onCancel: () => void;
}) {
  const t = useTranslations("design.tokens");
  const said = useId();
  const [name, setName] = useState("");
  const [from, setFrom] = useState(first);
  const bad = name !== "" && !themeNameSchema.safeParse(name).success;
  const wrong = themes.includes(name) ? "taken" : bad ? "bad" : null;
  return (
    <form
      aria-label={t("add.open")}
      className="flex shrink-0 flex-col gap-3 p-1"
      onSubmit={(event) => {
        event.preventDefault();
        if (name && !wrong) void onAdd(name, from);
      }}
    >
      <Labelled label={t("add.name")}>
        {(id) => (
          <Input
            id={id}
            autoComplete="off"
            spellCheck={false}
            value={name}
            aria-invalid={wrong ? true : undefined}
            aria-describedby={said}
            onChange={(event) => setName(typedName(event.target.value))}
          />
        )}
      </Labelled>
      <Labelled label={t("add.from")}>
        {(id) => (
          <Select<string> value={from ?? ""} onValueChange={(next) => setFrom(next || null)}>
            <SelectTrigger id={id} className="w-full data-placeholder:text-foreground">
              <SelectValue>{from ?? t("base")}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="">{t("base")}</SelectItem>
              {themes.map((one) => (
                <SelectItem key={one} value={one}>
                  {one}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </Labelled>
      <p id={said} className="type-caption text-muted-foreground">
        {wrong ? t(`add.${wrong}`) : t("add.note", { name: name || t("add.example") })}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={!name || wrong !== null} pending={pending}>
          {t("add.submit")}
        </Button>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          {t("add.cancel")}
        </Button>
      </div>
    </form>
  );
}
