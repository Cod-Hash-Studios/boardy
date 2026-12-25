/** "Tout voir", asked of the canvas mounted. */
export const FIT_EVENT = "board:fit";

export const fitPage = () => window.dispatchEvent(new Event(FIT_EVENT));

/** The same once the screens `paths` names, just written, are on the page. */
export const LANDED_EVENT = "board:landed";

export const fitLanded = (paths: readonly string[]) =>
  window.dispatchEvent(new CustomEvent(LANDED_EVENT, { detail: paths }));

/** An image chosen by the image tool, handed to the canvas mounted (its `detail`, a `File`). */
export const IMAGE_EVENT = "board:image";
