import { expect, it } from "bun:test";
import { render, screen } from "@testing-library/react";
import { Skeleton } from "@/components/ui/skeleton";

it("gives a screen reader text to read, in a live region that is not muted", () => {
  render(<Skeleton label="Loading…" />);
  const status = screen.getByRole("status");
  // `aria-busy` would hold the announcement back until removed, which it never is.
  expect(status.textContent).toBe("Loading…");
  expect(status.hasAttribute("aria-busy")).toBe(false);
});

it("hides a decorative skeleton from assistive technology", () => {
  const { container } = render(<Skeleton decorative />);
  expect(container.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
  expect(screen.queryByRole("status")).toBeNull();
});
