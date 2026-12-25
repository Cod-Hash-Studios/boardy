"use client";

import type { ComponentDTO } from "@app/types/modules/design/dto";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { calledOf, type Use, writtenUse } from "../component-words";
import { CopyCode } from "./copy-code";
import { Choice, Labelled } from "./setting-fields";

/** A component's settings, tried, and the line that writes that use of it in a screen. */
export function ComponentUse({ component }: { component: ComponentDTO }) {
  const t = useTranslations("design.component");
  const [use, setUse] = useState<Use>({
    settings: Object.fromEntries(
      component.settings.map((one) => [one.name, one.default ?? ""] as const),
    ),
    state: "",
    words: component.words ? calledOf(component.name) : "",
  });
  const code = writtenUse(component, use);
  return (
    <div className="flex flex-col gap-2">
      {component.settings.map(({ name, values, default: usual }) => (
        <Choice
          key={name}
          label={calledOf(name)}
          value={use.settings[name] ?? ""}
          values={values}
          // Without a default, a use may leave it out.
          none={usual === null ? t("untouched") : null}
          onChange={(value) => setUse({ ...use, settings: { ...use.settings, [name]: value } })}
        />
      ))}
      {component.states.length > 0 && (
        <Choice
          label={t("state")}
          value={use.state}
          values={component.states}
          none={t("rest")}
          onChange={(state) => setUse({ ...use, state })}
        />
      )}
      {component.words && (
        <Labelled label={t("words")}>
          {(id) => (
            <Input
              id={id}
              className="h-(--size-input-sm)"
              autoComplete="off"
              value={use.words}
              onChange={(event) => setUse({ ...use, words: event.target.value })}
            />
          )}
        </Labelled>
      )}
      <div className="flex flex-col items-start gap-3 pt-3">
        <h3 className="type-label">{t("write")}</h3>
        <code className="w-full rounded-control bg-input-fill p-3 type-code wrap-anywhere">
          {code}
        </code>
        <CopyCode code={code} variant="secondary" size="sm" />
      </div>
    </div>
  );
}
