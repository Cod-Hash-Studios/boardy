import { afterEach, describe, expect, test } from "bun:test";
import { BoardVideos } from "../../../../src/modules/boards/canvas/board-videos";
import type { PageNode } from "../../../../src/modules/boards/engine/page-store";

const SIZE = { width: 1440, height: 900, dpr: 1 };
const LABELS = {
  play: "Play",
  pause: "Pause",
  soundOn: "Sound on",
  soundOff: "Sound off",
  seek: "Seek",
  volume: "Volume",
  fullscreen: "Full screen",
};

const film = (id: string, more: Partial<PageNode> = {}): PageNode => ({
  id,
  kind: "object",
  parentId: null,
  depth: 0,
  name: "",
  object: { kind: "image", fileKey: id, video: { fileKey: `${id}.mp4`, url: `/${id}.mp4` } },
  x: 100,
  y: 100,
  w: 480,
  h: 270,
  ...more,
});
const nodesOf = (...nodes: PageNode[]) => new Map(nodes.map((node) => [node.id, node]));

let videos: BoardVideos | null = null;
function open(...nodes: PageNode[]) {
  const host = document.createElement("div");
  document.body.append(host);
  const made = new BoardVideos(host, LABELS);
  videos = made;
  made.update(nodesOf(...nodes));
  made.follow({ x: 0, y: 0, zoom: 1 }, SIZE);
  return {
    videos: made,
    controls: () => [...host.querySelectorAll<HTMLElement>("[data-video]")],
    played: () => [...host.querySelectorAll("video")],
  };
}

afterEach(() => {
  videos?.close();
  videos = null;
  document.body.replaceChildren();
});

describe("the videos on the canvas", () => {
  test("a video has a button over its first frame, and nothing of it is loaded before it is played", () => {
    const { controls, played } = open(film("a"));
    expect(controls().map(({ dataset }) => dataset.video)).toEqual(["a"]);
    expect(played().length).toBe(0);
    controls()[0]?.querySelector<HTMLButtonElement>("[data-video-play]")?.click();
    expect(played().map((one) => [one.getAttribute("src"), one.muted])).toEqual([["/a.mp4", true]]);
  });

  test("it follows the camera and its image in the canvas's frame, and leaves with it", () => {
    const { videos, controls, played } = open(film("a"));
    controls()[0]?.querySelector<HTMLButtonElement>("[data-video-play]")?.click();
    const place = () => [played()[0]?.style.transform, played()[0]?.style.width];
    videos.follow({ x: 50, y: 0, zoom: 2 }, SIZE);
    expect(place()).toEqual(["translate(100px,200px)", "960px"]);
    videos.update(nodesOf(film("a", { x: 150 })));
    videos.follow({ x: 50, y: 0, zoom: 2 }, SIZE);
    expect(place()).toEqual(["translate(200px,200px)", "960px"]);
    videos.update(nodesOf());
    videos.follow({ x: 50, y: 0, zoom: 2 }, SIZE);
    expect([controls().length, played().length]).toEqual([0, 0]);
  });

  test("one played and moved far out of the view is let go", () => {
    const { videos, controls, played } = open(film("a"));
    controls()[0]?.querySelector<HTMLButtonElement>("[data-video-play]")?.click();
    videos.follow({ x: 9000, y: 0, zoom: 1 }, SIZE);
    expect(played().length).toBe(0);
  });
});
