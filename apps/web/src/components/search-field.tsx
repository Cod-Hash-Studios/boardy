import { Search } from "lucide-react";
import type { ComponentProps } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** What a list is searched by, the same everywhere: its magnifier in it, its name in its place. */
export function SearchField({
  label,
  placeholder = label,
  className,
  onSearch,
  ...props
}: Omit<ComponentProps<typeof Input>, "type" | "onChange" | "aria-label"> & {
  label: string;
  onSearch: (words: string) => void;
  /** The field's place on the page. */
  className?: string | undefined;
}) {
  return (
    <div className={cn("relative shrink-0", className)}>
      <Search
        aria-hidden
        className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-muted-foreground"
      />
      <Input
        type="search"
        aria-label={label}
        placeholder={placeholder}
        autoComplete="off"
        className="ps-9 [&::-webkit-search-cancel-button]:grayscale"
        onChange={(event) => onSearch(event.target.value)}
        {...props}
      />
    </div>
  );
}
