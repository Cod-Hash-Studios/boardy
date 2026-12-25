import { expect, it } from "bun:test";
import { clock, SourceSpan } from "@/components/ai/source-span";
import { messageOf, renderWithProviders } from "../helpers/render";

const t = messageOf();

it("labels a page's box and an audio's stretch as references to their material", () => {
  const materials = { scan: { label: "Scan" }, call: { label: "Call" } };
  const { container, unmount } = renderWithProviders(
    <SourceSpan
      span={{ kind: "audio", material: "call", startMs: 65_000, endMs: 3_725_000 }}
      materials={materials}
    />,
  );
  expect(container.textContent).toBe(
    t("common.ai.source.audio", { material: "Call", start: "1:05", end: "1:02:05" }),
  );
  unmount();
  const page = renderWithProviders(
    <SourceSpan
      span={{
        kind: "page",
        material: "scan",
        page: 0,
        box: { x: 12.4, y: 300, width: 10, height: 10 },
      }}
      materials={materials}
    />,
  );
  expect(page.container.textContent).toBe(
    t("common.ai.source.page", { material: "Scan", page: 1, x: "12", y: "300" }),
  );
  expect(clock(59_999)).toBe("0:59");
});

it("says when no passage of the material holds the value", () => {
  const { container } = renderWithProviders(<SourceSpan span={null} materials={{}} />);
  expect(container.textContent).toBe(t("common.ai.source.none"));
  expect(container.querySelector("p")?.textContent).toBe(t("common.ai.source.none"));
});
