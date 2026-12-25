"use client";

import { useEffect, useId, useState } from "react";

export interface TocItem {
  id: string;
  title: string;
}

/** How far down the screen a part's title must have come for the part to be the one read. */
const READING_LINE = 0.3;

/** The part being read: the last whose title passed the reading line. */
function partRead(items: readonly TocItem[]): string | undefined {
  const line = window.innerHeight * READING_LINE;
  const page = document.documentElement;
  let read = items[0]?.id;
  // Before any scroll the first part is the one read, however short it is, and on a page that
  // fits the screen it stays so.
  if (window.scrollY <= 0) return read;
  if (window.innerHeight + window.scrollY >= page.scrollHeight - 1) {
    // At the page's end the last parts never reach the reading line. The one the address names,
    // by a click here or a link from elsewhere, is the one read while its title is on screen;
    // otherwise the last.
    const named = items.find(({ id }) => window.location.hash === `#${id}`)?.id;
    const top = named && document.getElementById(named)?.getBoundingClientRect().top;
    if (named && typeof top === "number" && top >= 0 && top < window.innerHeight) return named;
    return items.at(-1)?.id;
  }
  for (const { id } of items) {
    const top = document.getElementById(id)?.getBoundingClientRect().top;
    if (top !== undefined && top <= line) read = id;
  }
  return read;
}

/**
 * A legal page's table of contents: a list above the text on a phone, a rail that stays in view
 * beside it from `lg`, the part being read marked as the page scrolls. Its words come as props,
 * so it reads no message domain of its own.
 */
export function LegalToc({ label, items }: { label: string; items: readonly TocItem[] }) {
  const labelId = useId();
  const [current, setCurrent] = useState(items[0]?.id);

  useEffect(() => {
    // A dozen positions read per scroll event, and a state that changes only at a section's edge.
    const read = () => setCurrent(partRead(items));
    read();
    window.addEventListener("scroll", read, { passive: true });
    window.addEventListener("resize", read);
    return () => {
      window.removeEventListener("scroll", read);
      window.removeEventListener("resize", read);
    };
  }, [items]);

  return (
    <nav aria-labelledby={labelId} data-legal-toc className="lg:w-72 lg:shrink-0">
      <div className="flex flex-col gap-(--spacing-stack) rounded-surface bg-card p-(--spacing-card) lg:sticky lg:top-(--spacing-section)">
        <p id={labelId} className="type-label text-muted-foreground">
          {label}
        </p>
        <ol className="flex flex-col gap-1">
          {items.map((item, index) => (
            <li key={item.id}>
              <a
                href={`#${item.id}`}
                aria-current={current === item.id ? "location" : undefined}
                onClick={() => setCurrent(item.id)}
                className="type-body flex items-baseline gap-3 rounded-control px-3 py-2 text-muted-foreground transition-colors hover:text-foreground focus-visible:focus-ring focus-visible:ring-ring aria-[current]:bg-selected aria-[current]:text-foreground"
              >
                <span aria-hidden="true" className="type-caption">
                  {String(index + 1).padStart(2, "0")}
                </span>
                {item.title}
              </a>
            </li>
          ))}
        </ol>
      </div>
    </nav>
  );
}
