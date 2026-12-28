"use client";

import { useEffect, useRef } from "react";
import { SearchField } from "@/components/search-field";
import "./home.css";

/** A home's one search, over what it lists: Cmd or Ctrl and K go to it from anywhere on the page. */
export function HomeSearch({
  label,
  placeholder = label,
  value,
  onSearch,
}: {
  label: string;
  /** What one may ask, where it says more than the search's name. */
  placeholder?: string;
  value: string;
  onSearch: (words: string) => void;
}) {
  const field = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "k" || !(event.metaKey || event.ctrlKey) || event.shiftKey) return;
      event.preventDefault();
      field.current?.querySelector("input")?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div ref={field} className="home-search">
      <SearchField
        label={label}
        placeholder={placeholder}
        value={value}
        onSearch={onSearch}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          if (value) onSearch("");
          else event.currentTarget.blur();
        }}
        aria-keyshortcuts="Meta+K Control+K"
      />
      <span aria-hidden="true" className="home-search-key">
        ⌘K
      </span>
    </div>
  );
}
