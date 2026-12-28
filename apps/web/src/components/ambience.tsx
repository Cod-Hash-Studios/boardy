import type { CSSProperties } from "react";
import { vividOf } from "@/lib/vivid";
import "./ambience.css";

/** As many as the window has thirds. */
const SHOWN = 3;

/**
 * The light a page takes from what it shows, in the glass theme: its first pictures side by side, so
 * soft that only their colours are left, behind the page and the sidebar over it. Any other theme
 * shows none.
 */
export function Ambience({ pictures }: { pictures: readonly string[] }) {
  if (pictures.length === 0) return null;
  return (
    <div aria-hidden="true" className="ambience">
      <div>
        {pictures.slice(0, SHOWN).map((picture) => (
          // biome-ignore lint/performance/noImgElement: a short-lived signed address, which an optimiser would cache past its life.
          <img key={picture} src={picture} alt="" decoding="async" />
        ))}
      </div>
    </div>
  );
}

/** The same light from colours known ahead, the vivid ones alone: a page of greys keeps its own ground. */
export function Glow({ colours }: { colours: readonly string[] }) {
  const lights = vividOf(colours, SHOWN);
  if (lights.length === 0) return null;
  return (
    <div aria-hidden="true" className="ambience" data-glow="">
      <div>
        {lights.map((colour) => (
          <span key={colour} style={{ "--light": colour } as CSSProperties} />
        ))}
      </div>
    </div>
  );
}
