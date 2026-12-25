import { expect, it } from "bun:test";
import { withRule } from "../src/modules/projects/service";

it("adds a rule as one line at the end of a project's rules, whatever ends them", () => {
  expect(withRule("", "No film in a header")).toBe("- No film in a header\n");
  expect(withRule("# Rules\n- Green only\n\n", " No film\n in a header ")).toBe(
    "# Rules\n- Green only\n- No film in a header\n",
  );
});

it("writes no rule twice", () => {
  const text = "- Green only\n- No film in a header";
  expect(withRule(text, "Green  only")).toBe(text);
});
