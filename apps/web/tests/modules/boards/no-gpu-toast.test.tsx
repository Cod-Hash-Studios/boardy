import { expect, it } from "bun:test";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useNoGpuToast } from "@/modules/boards/components/use-no-gpu-toast";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();

function Probe() {
  const say = useNoGpuToast();
  return (
    <button type="button" onClick={say}>
      opened
    </button>
  );
}

it("says once that boards are slow here and what to do, until it is closed (BRD-69)", async () => {
  renderWithProviders(<Probe />);
  const opened = screen.getByRole("button", { name: "opened" });
  await userEvent.click(opened);
  const region = await screen.findByRole("region", { name: t("common.ui.notifications") });
  await within(region).findByText(t("boards.board.noGpu.title"));
  expect(region.textContent).toContain(t("boards.board.noGpu.description"));
  await userEvent.click(within(region).getByRole("button", { name: t("common.ui.dismiss") }));
  await waitFor(() => expect(screen.queryByText(t("boards.board.noGpu.title"))).toBeNull());
  // The next page of the board opens a canvas of its own.
  await userEvent.click(opened);
  expect(screen.queryByText(t("boards.board.noGpu.title"))).toBeNull();
});
