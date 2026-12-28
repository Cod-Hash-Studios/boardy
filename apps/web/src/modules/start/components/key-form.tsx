"use client";

import {
  LOCAL_KEY_IDS,
  LOCAL_RUN_LIMITS,
  type LocalAgentsBridge,
  type LocalKeyId,
  localKeySchema,
} from "@app/types/modules/agents/local";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { z } from "zod";
import { Form, FormSubmit, useAppForm } from "@/components/form";
import { FormField } from "@/components/form-field";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

/**
 * STA-20: a key of the person's own, handed to the app, which keeps it in the machine's safe. It
 * goes nowhere else: no request of this page ever holds it.
 */
export function KeyForm({
  bridge,
  onKept,
}: {
  bridge: LocalAgentsBridge;
  onKept: (id: LocalKeyId) => void;
}) {
  const t = useTranslations("start.agent");
  const [id, setId] = useState<LocalKeyId>("anthropic-key");
  const form = useAppForm<{ key: string }>({
    resolver: zodResolver(
      z.object({
        key: z.string().refine((key) => localKeySchema.safeParse({ id, key }).success, {
          message: t("keyRefused"),
        }),
      }),
    ),
    defaultValues: { key: "" },
  });

  async function onSubmit({ key }: { key: string }) {
    const kept = await bridge.keepKey({ id, key: key.trim() }).catch(() => false);
    if (!kept) {
      form.setError("key", { message: t("keyNotKept") });
      return;
    }
    form.reset();
    onKept(id);
  }

  return (
    <Form form={form} guard={false} onSubmit={onSubmit} className="flex flex-col gap-4">
      <ToggleGroup
        type="single"
        variant="outline"
        aria-label={t("keyOf")}
        value={id}
        onValueChange={(value) => value && setId(value as LocalKeyId)}
      >
        {LOCAL_KEY_IDS.map((one) => (
          <ToggleGroupItem key={one} value={one}>
            {t(`names.${one}`)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <FormField control={form.control} name="key" label={t("key")} description={t("keyNote")}>
        {(field, props) => (
          <Input
            {...field}
            {...props}
            type="password"
            autoComplete="off"
            spellCheck={false}
            maxLength={LOCAL_RUN_LIMITS.key}
          />
        )}
      </FormField>
      <FormSubmit className="w-full">{t("keepKey")}</FormSubmit>
    </Form>
  );
}
