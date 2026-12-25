import { describe, expect, it } from "bun:test";
import { renderToString } from "react-dom/server";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/** Radix fills the trigger's label only once the list mounts in the browser, so the server paint is empty. */
describe("SelectValue", () => {
  it("paints the chosen value's label on the server", () => {
    const html = renderToString(
      <Select value="admin">
        <SelectTrigger aria-label="Role">
          <SelectValue>Administrator</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="admin">Administrator</SelectItem>
        </SelectContent>
      </Select>,
    );
    expect(html).toMatch(/data-slot="select-value"[^>]*>Administrator</);
  });
});
