"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useTranslations } from "next-intl";
import { useTheme } from "next-themes";
import { useSyncExternalStore } from "react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

const SCHEMES = [
  { value: "light", icon: Sun },
  { value: "dark", icon: Moon },
  { value: "system", icon: Monitor },
] as const;

const unsubscribe = () => () => {};

/**
 * The light or dark scheme, or the system's, saved as it is chosen. Named by
 * its row's label; no choice shows before the browser read the stored one.
 * `compact`, in a row of a panel: its three icons alone, each named for a reader.
 */
export function SchemePicker({
  labelledBy,
  compact = false,
}: {
  labelledBy: string;
  compact?: boolean;
}) {
  const t = useTranslations("common.theme");
  const { theme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(
    unsubscribe,
    () => true,
    () => false,
  );
  return (
    <ToggleGroup
      type="single"
      variant="segment"
      aria-labelledby={labelledBy}
      value={mounted ? (theme ?? "light") : ""}
      onValueChange={(value) => value && setTheme(value)}
      className="w-fit"
    >
      {SCHEMES.map(({ value, icon: Icon }) => (
        <ToggleGroupItem
          key={value}
          value={value}
          aria-label={compact ? t(value) : undefined}
          title={compact ? t(value) : undefined}
        >
          <Icon />
          {compact ? null : t(value)}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
