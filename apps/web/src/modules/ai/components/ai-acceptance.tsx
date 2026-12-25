"use client";

import { useAiAcceptance } from "@app/data/modules/ai/hooks";
import { LIMITS } from "@app/types";
import { ChartColumn } from "lucide-react";
import { useTranslations } from "next-intl";
import { DataTable } from "@/components/data-table/data-table";
import { QueryState } from "@/components/query-state";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useFormatter } from "@/hooks/use-formatter";

/**
 * How each AI task's proposals fared, by prompt version.
 * Mounted only for `manageAi` roles, so it needs no gate.
 * It names no vendor or budget: the privacy policy is the place for those.
 */
export function AiAcceptanceCard() {
  const t = useTranslations("ai.acceptance");
  const format = useFormatter();
  const acceptance = useAiAcceptance();
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">{t("title")}</CardTitle>
        <CardDescription>{t("description", { days: LIMITS.aiProposalKeptDays })}</CardDescription>
      </CardHeader>
      <CardContent>
        <QueryState
          query={acceptance}
          skeleton="h-24 w-full"
          error={t("loadError")}
          empty={{
            when: (data) => data.tasks.length === 0,
            icon: ChartColumn,
            title: t("empty.title"),
            description: t("empty.description"),
          }}
        >
          {(data) => (
            <DataTable
              label={t("title")}
              rows={data.tasks}
              rowKey={(row) => `${row.task}@${row.promptVersion}`}
              rowName={(row) => t("rowName", { task: row.task, version: row.promptVersion })}
              dense
              inCard
              columns={[
                { header: t("task"), cell: (row) => row.task },
                { header: t("version"), cell: (row) => row.promptVersion, numeric: true },
                { header: t("open"), cell: (row) => row.open, numeric: true },
                { header: t("accepted"), cell: (row) => row.accepted, numeric: true },
                { header: t("edited"), cell: (row) => row.edited, numeric: true },
                { header: t("rejected"), cell: (row) => row.rejected, numeric: true },
                {
                  header: t("rate"),
                  numeric: true,
                  cell: (row) =>
                    row.acceptanceRate === null
                      ? t("noDecision")
                      : format.number(row.acceptanceRate, { style: "percent" }),
                },
              ]}
            />
          )}
        </QueryState>
      </CardContent>
    </Card>
  );
}
