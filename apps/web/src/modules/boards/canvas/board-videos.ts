import type { Camera, ViewSize } from "@app/canvas/render/camera";
import type { PageNode, PageSnapshot } from "../engine/page-store";
import { type VideoBox, type VideoLabels, VideoLayer } from "../engine/video-layer";
import { viewOf } from "./live-screens";

/**
 * The page's videos, played in place (BRD-06): the video layer over the canvas, which draws each
 * one's first frame as it draws any image.
 */
export class BoardVideos {
  readonly #layer: VideoLayer;
  readonly #items = new Map<string, { readonly node: PageNode; readonly item: VideoBox }>();
  #nodes: PageSnapshot["nodes"] | null = null;
  #isChanged = true;

  constructor(host: HTMLElement, labels: VideoLabels) {
    this.#layer = new VideoLayer(labels);
    host.append(this.#layer.root, this.#layer.controls);
  }

  update(nodes: PageSnapshot["nodes"]): void {
    if (nodes === this.#nodes) return;
    this.#nodes = nodes;
    for (const id of this.#items.keys())
      if (!nodes.has(id)) {
        this.#items.delete(id);
        this.#isChanged = true;
      }
    for (const node of nodes.values()) {
      const url = node.object?.kind === "image" && node.object.video?.url;
      if (!url || this.#items.get(node.id)?.node === node) continue;
      const { id, x, y, w, h } = node;
      this.#items.set(id, { node, item: { id, x, y, w, h, url } });
      this.#isChanged = true;
    }
  }

  /** In the frame the canvas is drawn in: the videos move with it. */
  follow(camera: Camera, size: ViewSize): void {
    if (this.#items.size === 0 && !this.#isChanged) return;
    const items = [...this.#items.values()].map(({ item }) => item);
    this.#layer.sync(viewOf(camera, size), items, this.#isChanged);
    this.#isChanged = false;
  }

  close(): void {
    this.#layer.dispose();
  }
}
