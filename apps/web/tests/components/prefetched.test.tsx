import { expect, it } from "bun:test";
import {
  type DehydratedState,
  dehydrate,
  type InfiniteData,
  QueryClient,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Prefetched } from "@/lib/api/prefetched";
import { testQueryClient } from "../helpers/fixtures";
import { renderWithProviders } from "../helpers/render";

type Page = { rows: string[]; next: number | null };

function sent(key: string, data: unknown, at: number): DehydratedState {
  const server = new QueryClient();
  server.setQueryData([key], data, { updatedAt: at });
  return dehydrate(server);
}

function firstPage(rows: string[]): InfiniteData<Page, number> {
  return { pages: [{ rows, next: 1 }], pageParams: [0] };
}

function List({ next }: { next: () => Promise<Page> }) {
  const query = useInfiniteQuery({
    queryKey: ["list"],
    queryFn: ({ pageParam }) =>
      pageParam === 0 ? Promise.resolve({ rows: ["refetched"], next: 1 }) : next(),
    initialPageParam: 0,
    getNextPageParam: (last: Page) => last.next ?? undefined,
    staleTime: Number.POSITIVE_INFINITY,
  });
  return (
    <>
      <ul>
        {query.data?.pages
          .flatMap((page) => page.rows)
          .map((row) => (
            <li key={row}>{row}</li>
          ))}
      </ul>
      <button
        type="button"
        aria-busy={query.isFetchingNextPage}
        onClick={() => void query.fetchNextPage()}
      >
        Show more
      </button>
    </>
  );
}

function Name() {
  const query = useQuery({
    queryKey: ["name"],
    queryFn: () => new Promise<string>(() => {}),
    staleTime: Number.POSITIVE_INFINITY,
  });
  return <p>{query.data ?? "none"}</p>;
}

function rows() {
  return screen.queryAllByRole("listitem").map((row) => row.textContent);
}

it("fills the first paint, then takes a newer server copy of a query the browser has not moved past", async () => {
  const view = renderWithProviders(
    <Prefetched state={sent("name", "Olive", 1000)}>
      <Name />
    </Prefetched>,
  );
  expect(view.container.textContent).toBe("Olive");

  view.rerender(
    <Prefetched state={sent("name", "Olivia", 2000)}>
      <Name />
    </Prefetched>,
  );
  await screen.findByText("Olivia");
});

it("keeps a next page loading, and the pages it brought, when a refresh sends the first page again", async () => {
  const queryClient = testQueryClient();
  let answer: (page: Page) => void = () => {};
  const next = () =>
    new Promise<Page>((resolve) => {
      answer = resolve;
    });
  const view = renderWithProviders(
    <Prefetched state={sent("list", firstPage(["a"]), 1000)}>
      <List next={next} />
    </Prefetched>,
    { queryClient },
  );
  const more = screen.getByRole("button", { name: "Show more" });

  await userEvent.click(more);
  await waitFor(() => expect(more.getAttribute("aria-busy")).toBe("true"));

  view.rerender(
    <Prefetched state={sent("list", firstPage(["a"]), Date.now() + 1000)}>
      <List next={next} />
    </Prefetched>,
  );
  // `isFetchingNextPage` reads this, and TanStack's boundary would set it to null.
  expect(queryClient.getQueryState(["list"])?.fetchMeta).not.toBeNull();

  answer({ rows: ["b"], next: null });
  await waitFor(() => expect(rows()).toEqual(["a", "b"]));

  view.rerender(
    <Prefetched state={sent("list", firstPage(["a"]), Date.now() + 2000)}>
      <List next={next} />
    </Prefetched>,
  );
  const kept = queryClient.getQueryData<InfiniteData<Page, number>>(["list"]);
  expect(kept?.pages.flatMap((page) => page.rows)).toEqual(["a", "b"]);
});

function StaleName() {
  const query = useQuery({ queryKey: ["name"], queryFn: () => new Promise<string>(() => {}) });
  return <p>{query.data ?? "none"}</p>;
}

it("takes the server's newer copy over a stale query's own refetch, when the person comes back to its page", async () => {
  const queryClient = testQueryClient();
  queryClient.setQueryData(["name"], "Olive", { updatedAt: 1000 });

  // The mount refetch starts in the read's effect, before the boundary's.
  renderWithProviders(
    <Prefetched state={sent("name", "Olivia", 2000)}>
      <StaleName />
    </Prefetched>,
    { queryClient },
  );

  expect(queryClient.getQueryState(["name"])?.fetchStatus).toBe("fetching");
  expect(queryClient.getQueryData(["name"])).toBe("Olivia");
  await screen.findByText("Olivia");
});
