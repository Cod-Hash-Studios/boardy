import { expect, it } from "bun:test";
import { screen, within } from "@testing-library/react";
import { AiAcceptanceCard } from "@/modules/ai/components/ai-acceptance";
import { installApi, success } from "../../helpers/api";
import { signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();

it("shows each task's acceptance by prompt version", async () => {
  installApi({
    "GET /api/v1/ai/acceptance": () => ({
      data: success({
        tasks: [
          {
            task: "notes.summarise",
            promptVersion: 3,
            open: 1,
            accepted: 3,
            edited: 1,
            rejected: 0,
            acceptanceRate: 0.75,
          },
        ],
      }),
    }),
  });
  renderWithProviders(<AiAcceptanceCard />, { queryClient: signedInCache() });

  const table = await screen.findByRole("table", { name: t("ai.acceptance.title") });
  expect(within(table).queryByText("notes.summarise")).not.toBeNull();
  expect(within(table).queryByText(/75/)).not.toBeNull();
});
