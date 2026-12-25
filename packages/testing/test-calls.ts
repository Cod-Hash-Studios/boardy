import ts from "typescript";

/**
 * Reads a test file's syntax tree rather than its text, so a comment, a
 * string or a skipped test proves nothing.
 */

const TEST_ROOTS = new Set(["test", "it", "describe"]);
const RUNS = new Set(["only", "concurrent", "serial", "parallel", "if", "each", "slow"]);

/** Modifiers under which a test never runs or proves nothing. */
const SKIPS: ReadonlySet<string> = new Set([
  "skip",
  "todo",
  "skipIf",
  "todoIf",
  "failing",
  "fixme",
  "fail",
]);

/**
 * The `.if(…)` conditions that still run on some tier, written as in the
 * source. A test under any other condition counts as skipped.
 */
const RUN_CONDITIONS: ReadonlySet<string> = new Set(["KIT", "MOBILE"]);

interface TestTitle {
  path: string;
  title: string;
  live: boolean;
}

/** `it.each(…)(…)` gives `["it", "each"]`. */
function chainOf(callee: ts.Expression): string[] | null {
  if (ts.isIdentifier(callee)) return [callee.text];
  if (ts.isPropertyAccessExpression(callee)) {
    const head = chainOf(callee.expression);
    return head && [...head, callee.name.text];
  }
  // A modifier that takes its own arguments first: `it.if(cond)(…)`.
  if (ts.isCallExpression(callee)) return chainOf(callee.expression);
  return null;
}

function titleOf(node: ts.Expression | undefined): string | null {
  if (!node) return null;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) return node.getText().slice(1, -1);
  return null;
}

/** Playwright's `test.skip()` inside a body skips the test as it runs. */
function skipsItself(body: ts.Node | undefined): boolean {
  let found = false;
  const visit = (node: ts.Node) => {
    if (found) return;
    if (ts.isCallExpression(node)) {
      const chain = chainOf(node.expression);
      if (chain?.length === 2 && chain[0] === "test" && SKIPS.has(chain[1] ?? "")) found = true;
    }
    ts.forEachChild(node, visit);
  };
  if (body) visit(body);
  return found;
}

function unapprovedCondition(call: ts.CallExpression, modifiers: string[]): boolean {
  if (!modifiers.includes("if")) return false;
  const condition = ts.isCallExpression(call.expression) ? call.expression.arguments[0] : undefined;
  return !condition || !RUN_CONDITIONS.has(condition.getText());
}

/** What a registry of proofs reads, so a comment, a skip or a `todo` proves nothing. */
export const runsTitled = (path: string, source: string, title: string): boolean =>
  testTitles(path, source).some((test) => test.title === title && test.live);

/**
 * A test is `live` unless it, its group or its own body skips it. A test run
 * in some configurations only, such as `it.if(KIT)`, is live.
 */
function testTitles(path: string, source: string): TestTitle[] {
  const kind = path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, kind);
  const titles: TestTitle[] = [];
  const visit = (node: ts.Node, skipped: boolean): void => {
    if (!ts.isCallExpression(node)) {
      ts.forEachChild(node, (child) => visit(child, skipped));
      return;
    }
    const chain = chainOf(node.expression);
    const ofTests = chain !== null && TEST_ROOTS.has(chain[0] ?? "");
    const modifiers = chain?.slice(1) ?? [];
    const skips =
      skipped ||
      (ofTests &&
        (modifiers.some((name) => SKIPS.has(name)) || unapprovedCondition(node, modifiers)));
    if (ofTests && chain && !chain.includes("describe")) {
      const title = titleOf(node.arguments[0]);
      const known = modifiers.every((name) => RUNS.has(name) || SKIPS.has(name));
      if (title !== null && node.arguments.length >= 2 && known) {
        titles.push({ path, title, live: !skips && !skipsItself(node.arguments.at(-1)) });
      }
    }
    ts.forEachChild(node, (child) => visit(child, skips));
  };
  visit(file, false);
  return titles;
}

/**
 * Whether the call stands where it runs: at module level or in a running
 * group or test. A call in an `if`, an uncalled function or a skipped group
 * does not count.
 */
export function runsCall(path: string, source: string, callee: string, argument: string): boolean {
  const kind = path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, kind);
  const runningCallback = (body: ts.Node): boolean => {
    const call = body.parent;
    if (!ts.isCallExpression(call) || call.arguments.at(-1) !== body) return false;
    const chain = chainOf(call.expression);
    return (
      chain !== null &&
      TEST_ROOTS.has(chain[0] ?? "") &&
      !chain.slice(1).some((name) => SKIPS.has(name)) &&
      !unapprovedCondition(call, chain.slice(1)) &&
      runs(call)
    );
  };
  const runs = (call: ts.CallExpression): boolean => {
    const statement = call.parent;
    if (!ts.isExpressionStatement(statement)) return false;
    const holder = statement.parent;
    if (ts.isSourceFile(holder)) return true;
    const owner = ts.isBlock(holder) ? holder.parent : undefined;
    return (
      owner !== undefined &&
      (ts.isArrowFunction(owner) || ts.isFunctionExpression(owner)) &&
      runningCallback(owner)
    );
  };
  let found = false;
  const visit = (node: ts.Node): void => {
    if (found) return;
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === callee &&
      node.arguments[0] !== undefined &&
      ts.isIdentifier(node.arguments[0]) &&
      node.arguments[0].text === argument &&
      runs(node)
    )
      found = true;
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}
