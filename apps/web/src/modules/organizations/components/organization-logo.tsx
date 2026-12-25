"use client";

import {
  useRemoveOrganizationLogo,
  useSetOrganizationLogo,
} from "@app/data/modules/organizations/hooks";
import { LIMITS } from "@app/types";
import type { OrganizationDTO } from "@app/types/modules/organizations/dto";
import { useTranslations } from "next-intl";
import { useRef } from "react";
import { SettingRow } from "@/components/setting-row";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { useOutcome } from "@/hooks/use-outcome";
import { OrganizationMark } from "./organization-mark";

/** The sides a logo is tried at, the largest first: the first whose picture fits its bound is sent. */
const SIDES = [256, 192, 128, 96] as const;
const TYPES = ["image/webp", "image/png"] as const;

const encoded = (canvas: HTMLCanvasElement, type: string) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.9));

/**
 * The picture chosen, drawn again small in this browser: within the logo's side and weight, its
 * metadata gone with the redraw. `null` for a file the browser reads as no picture.
 */
async function logoOf(file: File): Promise<Blob | null> {
  const picture = await createImageBitmap(file).catch(() => null);
  if (!picture) return null;
  try {
    for (const side of SIDES) {
      const scale = Math.min(1, side / Math.max(picture.width, picture.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(picture.width * scale));
      canvas.height = Math.max(1, Math.round(picture.height * scale));
      canvas.getContext("2d")?.drawImage(picture, 0, 0, canvas.width, canvas.height);
      for (const type of TYPES) {
        const blob = await encoded(canvas, type);
        // A browser that cannot write a type answers another: only the type asked for is sent.
        if (blob?.type === type && blob.size <= LIMITS.organizationLogoBytes) return blob;
      }
    }
    return null;
  } finally {
    picture.close();
  }
}

/**
 * The organization's logo, in its settings: shown beside its name wherever the organization is,
 * chosen and taken away by who may rename it. Sent against the revision read, as the name is.
 */
export function OrganizationLogo({
  organization,
  canManage,
}: {
  organization: OrganizationDTO;
  canManage: boolean;
}) {
  const t = useTranslations("organizations.logo");
  const say = useOutcome();
  const set = useSetOrganizationLogo();
  const remove = useRemoveOrganizationLogo();
  const picker = useRef<HTMLInputElement>(null);

  async function chosen(file: File) {
    const picture = await logoOf(file);
    if (!picture) {
      toast.warning(t("unreadable"));
      return;
    }
    await say(set.mutateAsync({ picture, revision: organization.revision }), { done: t("saved") });
  }

  return (
    <SettingRow id="organization-logo" label={t("label")} help={canManage ? t("hint") : undefined}>
      <div className="flex flex-wrap items-center gap-3 md:justify-end">
        <OrganizationMark
          name={organization.name}
          logo={organization.logo}
          className="size-12 rounded-control type-heading"
        />
        {canManage ? (
          <>
            <Button
              variant="secondary"
              size="sm"
              pending={set.isPending}
              onClick={() => picker.current?.click()}
            >
              {organization.logo ? t("replace") : t("choose")}
            </Button>
            {organization.logo ? (
              <Button
                variant="ghost"
                size="sm"
                pending={remove.isPending}
                onClick={() =>
                  say(remove.mutateAsync({ revision: organization.revision }), {
                    done: t("removed"),
                  })
                }
              >
                {t("remove")}
              </Button>
            ) : null}
            <Input
              ref={picker}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              tabIndex={-1}
              aria-hidden
              className="hidden"
              onChange={(event) => {
                const [file] = event.target.files ?? [];
                // Emptied, so the same file chosen again is a change again.
                event.target.value = "";
                if (file) void chosen(file);
              }}
            />
          </>
        ) : null}
      </div>
    </SettingRow>
  );
}
