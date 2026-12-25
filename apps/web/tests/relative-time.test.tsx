import { expect, it } from "bun:test";
import { screen } from "@testing-library/react";
import { useRelativeTime } from "@/hooks/use-relative-time";
import { renderWithProviders } from "./helpers/render";

const NOW = new Date("2026-10-19T08:20:00.000Z");

function Ago({ instant }: { instant: string }) {
  return <p>{useRelativeTime().ago(instant)}</p>;
}

function Until({ instant }: { instant: string }) {
  return <p>{useRelativeTime().until(instant)}</p>;
}

it("writes a past instant against the request's clock", () => {
  renderWithProviders(<Ago instant="2026-10-19T08:15:00.000Z" />, { locale: "en", now: NOW });
  expect(screen.queryByText("5 minutes ago")).not.toBeNull();
});

it("writes an instant later than its clock, which a refetch brings, as now", () => {
  renderWithProviders(<Ago instant="2026-10-19T08:20:17.000Z" />, { locale: "en", now: NOW });
  expect(screen.queryByText("now")).not.toBeNull();
  expect(screen.queryByText("in 17 seconds")).toBeNull();
});

it("writes an instant to come, and one gone, as they are", () => {
  renderWithProviders(
    <>
      <Until instant="2026-10-21T08:20:00.000Z" />
      <Until instant="2026-10-17T08:20:00.000Z" />
    </>,
    { locale: "en", now: NOW },
  );
  expect(screen.queryByText("in 2 days")).not.toBeNull();
  expect(screen.queryByText("2 days ago")).not.toBeNull();
});
