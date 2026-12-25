import { toView } from "@app/canvas/render/camera";
import type { Rect } from "./changes";
import type { LiveView } from "./view-motion";

/**
 * BRD-06: the videos placed on the board. The canvas draws each one's first frame, its image, as it
 * draws any image; this layer plays it in place, a `<video>` laid over that image at its size on the
 * display, so it is sharp at every zoom. Nothing of a video is loaded before it is played: until then
 * its controls alone are here, a button to play it. Played, it keeps its controls, discreet until the
 * pointer comes over it; its sound is off until turned on. Out of the view, a video is let go.
 *
 * Two layers over the canvas: the videos, through which every press goes to the board (select, move,
 * resize as an image), and their controls over them, the one thing of a video that takes a press.
 */

/** A video as the layer lays it. */
export type VideoBox = Rect & { readonly id: string; readonly url: string };

/** What its controls say, in the person's language. */
export interface VideoLabels {
  play: string;
  pause: string;
  soundOn: string;
  soundOff: string;
  seek: string;
  volume: string;
  fullscreen: string;
}

/** Under this width on the display, in pixels, a video shows no control. */
const CONTROLS_PX = 96;
/** Under this height, its bar alone, no play button in its middle. */
const BUTTON_PX = 120;
/** How long a playing video's bar stays after the pointer last moved over it, in milliseconds. */
const IDLE_MS = 1800;
/** Around the view, in views: a video played and moved this far out is let go. */
const KEEP = 0.5;

const PLAY =
  "M8.5 6.35v11.3c0 1.08 1.17 1.76 2.1 1.21l9.53-5.65a1.4 1.4 0 0 0 0-2.42L10.6 5.14c-.93-.55-2.1.13-2.1 1.21Z";
const FULLSCREEN =
  "M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9v2H6v3H4Zm11-5h3.5A1.5 1.5 0 0 1 20 5.5V9h-2V6h-3V4ZM4 15h2v3h3v2H5.5A1.5 1.5 0 0 1 4 18.5V15Zm14 0h2v3.5a1.5 1.5 0 0 1-1.5 1.5H15v-2h3v-3Z";
const PAUSE =
  "M7 5h3a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm7 0h3a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z";
const SOUND_OFF =
  "M11 5.2 6.6 9H4a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h2.6l4.4 3.8a.6.6 0 0 0 1-.45V5.65a.6.6 0 0 0-1-.45Zm5.3 4.1 1.7 1.7 1.7-1.7 1.4 1.4-1.7 1.7 1.7 1.7-1.4 1.4-1.7-1.7-1.7 1.7-1.4-1.4 1.7-1.7-1.7-1.7Z";
const SOUND_ON =
  "M11 5.2 6.6 9H4a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h2.6l4.4 3.8a.6.6 0 0 0 1-.45V5.65a.6.6 0 0 0-1-.45Zm4.5 3.2a5 5 0 0 1 0 7.2l-1.4-1.4a3 3 0 0 0 0-4.4Zm2.8-2.8a9 9 0 0 1 0 12.8l-1.4-1.4a7 7 0 0 0 0-10Z";

function icon(path: string): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.style.cssText = "width:100%;height:100%;display:block";
  const drawn = document.createElementNS("http://www.w3.org/2000/svg", "path");
  drawn.setAttribute("d", path);
  drawn.setAttribute("fill", "currentColor");
  svg.append(drawn);
  return svg;
}

/** Drawn again only when it changes: a frame repaints the controls. */
function setIcon(button: HTMLButtonElement, path: string): void {
  if (button.dataset.icon === path) return;
  button.dataset.icon = path;
  button.replaceChildren(icon(path));
}

/** `m:ss`, or `h:mm:ss` past an hour. */
function clock(seconds: number): string {
  const whole = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = String(whole % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** A press on a control is the control's: the board under it selects nothing. */
function own(element: HTMLElement): void {
  element.style.pointerEvents = "auto";
  element.addEventListener("pointerdown", (event) => event.stopPropagation());
  element.addEventListener("dblclick", (event) => event.stopPropagation());
}

interface Slot {
  url: string;
  /** Where it stands on the display, in pixels from the canvas' corner. */
  at: { x: number; y: number; w: number; h: number };
  video: HTMLVideoElement | null;
  ui: HTMLDivElement;
  big: HTMLButtonElement;
  bar: HTMLDivElement;
  toggle: HTMLButtonElement;
  sound: HTMLButtonElement;
  track: HTMLDivElement;
  fill: HTMLDivElement;
  knob: HTMLDivElement;
  volume: HTMLDivElement;
  levelFill: HTMLDivElement;
  time: HTMLSpanElement;
  /** The pointer is over it, or was a moment ago. */
  hovered: boolean;
  idle: ReturnType<typeof setTimeout> | undefined;
}

const BUTTON_CSS =
  "display:flex;align-items:center;justify-content:center;padding:0;border:0;background:transparent;color:#fff;cursor:var(--cursor-pointer)";

export class VideoLayer {
  /** The videos, which take no press. */
  readonly root: HTMLDivElement;
  /** Their controls, over them. */
  readonly controls: HTMLDivElement;
  readonly #slots = new Map<string, Slot>();
  readonly #labels: VideoLabels;
  /** The view the last frame was drawn with. */
  #view: LiveView | null = null;
  #moved = 0;

  constructor(labels: VideoLabels) {
    this.#labels = labels;
    this.root = document.createElement("div");
    this.root.dataset.boardLayer = "videos";
    this.root.style.cssText =
      "position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:1";
    this.controls = document.createElement("div");
    this.controls.dataset.boardLayer = "video-controls";
    this.controls.style.cssText =
      "position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:2";
    window.addEventListener("pointermove", this.#hover, { passive: true });
  }

  /** In the frame the canvas is drawn in: each video's place on the display, kept or let go. */
  sync(view: LiveView, videos: readonly VideoBox[], isChanged: boolean): void {
    const was = this.#view;
    const isStill =
      was?.x === view.x &&
      was.y === view.y &&
      was.zoom === view.zoom &&
      was.width === view.width &&
      was.height === view.height;
    this.#view = view;
    if (isStill && !isChanged) return;
    const seen = new Set<string>();
    for (const e of videos) {
      const { url } = e;
      seen.add(e.id);
      const at = { ...toView(view, e), w: e.w * view.zoom, h: e.h * view.zoom };
      let slot = this.#slots.get(e.id);
      if (slot && slot.url !== url && !slot.video) {
        // Its address signed again: the next play reads the new one.
        slot.url = url;
      }
      if (!slot) {
        slot = this.#slot(e.id, url);
        this.#slots.set(e.id, slot);
      }
      slot.at = at;
      this.#place(slot, view);
    }
    for (const [id, slot] of this.#slots) if (!seen.has(id)) this.#drop(id, slot);
  }

  dispose(): void {
    window.removeEventListener("pointermove", this.#hover);
    for (const [id, slot] of this.#slots) this.#drop(id, slot);
    this.root.remove();
    this.controls.remove();
  }

  #slot(id: string, url: string): Slot {
    const ui = document.createElement("div");
    ui.dataset.video = id;
    ui.style.cssText = "position:absolute;left:0;top:0;pointer-events:none;display:none";

    const big = document.createElement("button");
    big.type = "button";
    big.dataset.videoPlay = "";
    big.setAttribute("aria-label", this.#labels.play);
    // Dark enough over the first frame to read on a light one.
    big.style.cssText = `${BUTTON_CSS};position:absolute;left:50%;top:50%;width:64px;height:64px;margin:-32px 0 0 -32px;border-radius:var(--radius-full,50%);background:rgba(16,16,20,.62);box-shadow:0 10px 32px rgba(0,0,0,.28),0 2px 6px rgba(0,0,0,.18);transition:transform .18s cubic-bezier(.2,.8,.2,1),background-color .18s`;
    const glyph = document.createElement("span");
    glyph.style.cssText =
      "width:28px;height:28px;margin-left:3px;filter:drop-shadow(0 1px 2px rgba(0,0,0,.3))";
    glyph.append(icon(PLAY));
    big.append(glyph);
    big.addEventListener("pointerenter", () => {
      big.style.transform = "scale(1.08)";
      big.style.backgroundColor = "rgba(16,16,20,.74)";
    });
    big.addEventListener("pointerleave", () => {
      big.style.transform = "";
      big.style.backgroundColor = "rgba(16,16,20,.62)";
    });
    big.addEventListener("pointerdown", () => {
      big.style.transform = "scale(.96)";
    });
    own(big);

    const bar = document.createElement("div");
    bar.dataset.videoBar = "";
    bar.style.cssText =
      "position:absolute;left:8px;right:8px;bottom:8px;display:flex;align-items:center;gap:4px;padding:4px 6px;border-radius:var(--radius-surface);background:rgba(16,16,20,.72);box-shadow:0 6px 20px rgba(0,0,0,.22);color:#fff;font:500 11px/1 var(--font-sans,system-ui);font-variant-numeric:tabular-nums;opacity:0;transform:translateY(4px);transition:opacity .2s,transform .2s";
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.dataset.videoToggle = "";
    toggle.style.cssText = `${BUTTON_CSS};width:26px;height:26px;flex:none;padding:4px`;
    own(toggle);
    const time = document.createElement("span");
    time.style.cssText = "flex:none;opacity:.9;white-space:nowrap;padding:0 4px";
    const track = document.createElement("div");
    track.setAttribute("role", "slider");
    track.setAttribute("aria-label", this.#labels.seek);
    track.tabIndex = 0;
    track.style.cssText =
      "position:relative;flex:1;height:16px;display:flex;align-items:center;cursor:var(--cursor-pointer);min-width:24px";
    const rail = document.createElement("div");
    rail.style.cssText =
      "position:relative;width:100%;height:3px;border-radius:var(--radius-control);background:rgba(255,255,255,.32);overflow:hidden;transition:height .12s";
    const fill = document.createElement("div");
    fill.style.cssText = "position:absolute;left:0;top:0;bottom:0;width:0;background:#fff";
    rail.append(fill);
    // Where it is, a knob shown while the pointer is over the track.
    const knob = document.createElement("div");
    knob.style.cssText =
      "position:absolute;top:50%;left:0;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:var(--radius-full,50%);background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.35);opacity:0;transform:scale(.5);transition:opacity .12s,transform .12s;pointer-events:none";
    track.append(rail, knob);
    track.addEventListener("pointerenter", () => {
      rail.style.height = "5px";
      knob.style.opacity = "1";
      knob.style.transform = "scale(1)";
    });
    track.addEventListener("pointerleave", () => {
      rail.style.height = "3px";
      knob.style.opacity = "0";
      knob.style.transform = "scale(.5)";
    });
    own(track);
    const sound = document.createElement("button");
    sound.type = "button";
    sound.dataset.videoSound = "";
    sound.style.cssText = `${BUTTON_CSS};width:26px;height:26px;flex:none;padding:4px`;
    own(sound);
    // Its volume, beside the sound: moved, it turns the sound on.
    const volume = document.createElement("div");
    volume.setAttribute("role", "slider");
    volume.setAttribute("aria-label", this.#labels.volume);
    volume.setAttribute("aria-valuemin", "0");
    volume.setAttribute("aria-valuemax", "100");
    volume.tabIndex = 0;
    volume.style.cssText =
      "position:relative;flex:none;width:56px;height:16px;display:flex;align-items:center;cursor:var(--cursor-pointer)";
    const level = document.createElement("div");
    level.style.cssText =
      "position:relative;width:100%;height:3px;border-radius:var(--radius-control);background:rgba(255,255,255,.32);overflow:hidden";
    const levelFill = document.createElement("div");
    levelFill.style.cssText = "position:absolute;left:0;top:0;bottom:0;width:0;background:#fff";
    level.append(levelFill);
    volume.append(level);
    own(volume);
    const full = document.createElement("button");
    full.type = "button";
    full.dataset.videoFullscreen = "";
    full.setAttribute("aria-label", this.#labels.fullscreen);
    full.style.cssText = `${BUTTON_CSS};width:28px;height:28px;flex:none;padding:5px`;
    full.append(icon(FULLSCREEN));
    own(full);
    bar.append(toggle, time, track, sound, volume, full);
    ui.append(big, bar);
    this.controls.append(ui);

    const slot: Slot = {
      url,
      at: { x: 0, y: 0, w: 0, h: 0 },
      video: null,
      ui,
      big,
      bar,
      toggle,
      sound,
      track,
      fill,
      knob,
      volume,
      levelFill,
      time,
      hovered: false,
      idle: undefined,
    };
    big.addEventListener("click", () => this.#play(id, slot));
    toggle.addEventListener("click", () => {
      if (!slot.video || slot.video.paused) this.#play(id, slot);
      else slot.video.pause();
    });
    sound.addEventListener("click", () => {
      if (!slot.video) return;
      slot.video.muted = !slot.video.muted;
      this.#paint(slot);
    });
    const setVolume = (clientX: number) => {
      const video = slot.video;
      if (!video) return;
      const box = volume.getBoundingClientRect();
      video.volume = Math.min(1, Math.max(0, (clientX - box.left) / Math.max(1, box.width)));
      video.muted = video.volume === 0;
      this.#paint(slot);
    };
    volume.addEventListener("pointerdown", (event) => {
      volume.setPointerCapture(event.pointerId);
      setVolume(event.clientX);
    });
    volume.addEventListener("pointermove", (event) => {
      if (volume.hasPointerCapture(event.pointerId)) setVolume(event.clientX);
    });
    volume.addEventListener("keydown", (event) => {
      const video = slot.video;
      if (!video || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
      event.preventDefault();
      event.stopPropagation();
      video.volume = Math.min(
        1,
        Math.max(0, video.volume + (event.key === "ArrowLeft" ? -0.1 : 0.1)),
      );
      video.muted = video.volume === 0;
    });
    // Full screen, with the browser's own controls there; back on the board, ours again.
    full.addEventListener("click", () => {
      if (!slot.video) this.#play(id, slot);
      const video = slot.video as
        | (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
        | null;
      if (!video) return;
      video.controls = true;
      if (video.requestFullscreen) void video.requestFullscreen().catch(() => {});
      else video.webkitEnterFullscreen?.();
    });
    const seekTo = (clientX: number) => {
      const video = slot.video;
      if (!video || !Number.isFinite(video.duration)) return;
      const box = track.getBoundingClientRect();
      const share = Math.min(1, Math.max(0, (clientX - box.left) / Math.max(1, box.width)));
      video.currentTime = share * video.duration;
      this.#paint(slot);
    };
    track.addEventListener("pointerdown", (event) => {
      track.setPointerCapture(event.pointerId);
      seekTo(event.clientX);
    });
    track.addEventListener("pointermove", (event) => {
      if (track.hasPointerCapture(event.pointerId)) seekTo(event.clientX);
    });
    track.addEventListener("keydown", (event) => {
      const video = slot.video;
      if (!video || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
      event.preventDefault();
      event.stopPropagation();
      video.currentTime = Math.max(0, video.currentTime + (event.key === "ArrowLeft" ? -5 : 5));
    });
    this.#paint(slot);
    return slot;
  }

  /** Its video made, loaded and played: the first and only time its bytes are asked for. */
  #play(id: string, slot: Slot): void {
    let video = slot.video;
    if (!video) {
      video = document.createElement("video");
      video.dataset.videoOf = id;
      video.muted = true;
      video.playsInline = true;
      video.preload = "auto";
      video.disablePictureInPicture = true;
      // Unseen until its first frame is there: the image under it shows that frame meanwhile.
      video.style.cssText =
        "position:absolute;left:0;top:0;object-fit:contain;background:transparent;opacity:0;transition:opacity .12s;pointer-events:none";
      const shown = () => {
        if (video) video.style.opacity = "1";
      };
      video.addEventListener("loadeddata", shown, { once: true });
      for (const type of ["play", "pause", "ended", "timeupdate", "volumechange", "loadedmetadata"])
        video.addEventListener(type, () => this.#paint(slot));
      video.addEventListener("fullscreenchange", () => {
        if (video && document.fullscreenElement !== video) video.controls = false;
      });
      video.addEventListener("webkitendfullscreen", () => {
        if (video) video.controls = false;
      });
      video.src = slot.url;
      this.root.append(video);
      slot.video = video;
      if (this.#view) this.#place(slot, this.#view);
    }
    void video.play().catch(() => this.#paint(slot));
  }

  /** Let go: its bytes, its element and its controls. */
  #drop(id: string, slot: Slot): void {
    this.#release(slot);
    clearTimeout(slot.idle);
    slot.ui.remove();
    this.#slots.delete(id);
  }

  #release(slot: Slot): void {
    const video = slot.video;
    if (!video) return;
    video.pause();
    video.removeAttribute("src");
    video.load();
    video.remove();
    slot.video = null;
    this.#paint(slot);
  }

  #place(slot: Slot, view: LiveView): void {
    const { x, y, w, h } = slot.at;
    const inView = x + w > 0 && y + h > 0 && x < view.width && y < view.height;
    const kept =
      x + w > -view.width * KEEP &&
      y + h > -view.height * KEEP &&
      x < view.width * (1 + KEEP) &&
      y < view.height * (1 + KEEP);
    if (slot.video && !kept) this.#release(slot);
    const box = `translate(${x}px,${y}px)`;
    if (slot.video) {
      slot.video.style.transform = box;
      slot.video.style.width = `${w}px`;
      slot.video.style.height = `${h}px`;
    }
    const shown = inView && w >= CONTROLS_PX;
    slot.ui.style.display = shown ? "block" : "none";
    if (!shown) return;
    slot.ui.style.transform = box;
    slot.ui.style.width = `${w}px`;
    slot.ui.style.height = `${h}px`;
    this.#paint(slot);
  }

  /** Its controls as its video stands: played or not, its sound, how far it is. */
  #paint(slot: Slot): void {
    const video = slot.video;
    const playing = !!video && !video.paused && !video.ended;
    const big = !playing && slot.at.h >= BUTTON_PX;
    slot.big.style.display = big ? "flex" : "none";
    // The bar: while it plays and the pointer is over it, once it was played and stands paused,
    // or with no room for the button in its middle.
    const bar = video ? !playing || slot.hovered : !big;
    slot.bar.style.opacity = bar ? "1" : "0";
    slot.bar.style.transform = bar ? "translateY(0)" : "translateY(4px)";
    slot.bar.style.pointerEvents = bar ? "auto" : "none";
    setIcon(slot.toggle, playing ? PAUSE : PLAY);
    slot.toggle.setAttribute("aria-label", playing ? this.#labels.pause : this.#labels.play);
    const muted = !video || video.muted;
    setIcon(slot.sound, muted ? SOUND_OFF : SOUND_ON);
    slot.sound.setAttribute("aria-label", muted ? this.#labels.soundOn : this.#labels.soundOff);
    slot.sound.style.visibility = video ? "visible" : "hidden";
    const duration = video && Number.isFinite(video.duration) ? video.duration : 0;
    const current = video?.currentTime ?? 0;
    const share = duration > 0 ? `${(current / duration) * 100}%` : "0";
    slot.fill.style.width = share;
    slot.knob.style.left = share;
    const level = video && !video.muted ? video.volume : 0;
    slot.levelFill.style.width = `${level * 100}%`;
    slot.volume.setAttribute("aria-valuenow", String(Math.round(level * 100)));
    slot.volume.style.display = video && slot.at.w >= 340 ? "flex" : "none";
    slot.time.textContent = duration > 0 ? `${clock(current)} / ${clock(duration)}` : "";
    slot.track.setAttribute("aria-valuemin", "0");
    slot.track.setAttribute("aria-valuemax", String(Math.round(duration)));
    slot.track.setAttribute("aria-valuenow", String(Math.round(current)));
    slot.track.setAttribute("aria-valuetext", slot.time.textContent);
    slot.time.style.display = slot.at.w >= 220 ? "inline" : "none";
  }

  /** The pointer over a playing video shows its bar, which leaves a moment after it stops moving. */
  readonly #hover = (event: PointerEvent): void => {
    const now = performance.now();
    if (now - this.#moved < 32) return;
    this.#moved = now;
    for (const slot of this.#slots.values()) {
      if (slot.ui.style.display === "none") continue;
      const box = slot.ui.getBoundingClientRect();
      const over =
        event.clientX >= box.left &&
        event.clientX <= box.right &&
        event.clientY >= box.top &&
        event.clientY <= box.bottom;
      if (!over && !slot.hovered) continue;
      clearTimeout(slot.idle);
      slot.hovered = over;
      if (over)
        slot.idle = setTimeout(() => {
          slot.hovered = false;
          this.#paint(slot);
        }, IDLE_MS);
      this.#paint(slot);
    }
  };
}
