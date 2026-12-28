import { AgentMark, type AgentMarkName } from "./agent-mark";

const SHOWN: readonly AgentMarkName[] = ["claude", "openai", "cursor"];

/** Who can draw what the field asks for (`components/references/reference-field.tsx`): their marks, read by nobody. */
export function FieldMarks() {
  return SHOWN.map((name) => (
    <span key={name} aria-hidden="true" className="pocket-mark" data-agent={name}>
      <AgentMark name={name} />
    </span>
  ));
}
