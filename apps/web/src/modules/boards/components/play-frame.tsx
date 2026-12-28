import type { PlayScreenDTO } from "@app/types/modules/boards/dto";
import type { ScreenLink, ScreenMessage } from "@app/types/modules/screens/channel";
import { type CSSProperties, useEffect, useEffectEvent, useRef } from "react";
import { useKeptUrl } from "@/hooks/use-kept-url";
import { cn } from "@/lib/utils";
import { ScreenChannel } from "../engine/screen-channel";
import type { PlayPlace } from "./play-place";
import type { PlayState } from "./play-state";

/** How long a press opens a link for, as long as a browser counts one. */
const PRESS_MS = 5000;
/** How much later than its link a press may come: the time two messages may cross in. */
const CROSSED_MS = 100;
/** How many words on what the screens share are kept of a page not shown yet. */
const OWED = 32;
/** From one screen to the next, about as long as the move itself. */
const MOVE_MS = 400;

type Changes = Extract<ScreenMessage, { type: "state" }>["changes"];

/** A document of the frame's, and what it was told. */
interface Page {
  channel: ScreenChannel;
  ready: boolean;
  /** The state it shows. */
  when: string | null;
  entered: boolean;
  /** Its last word on what the screens share, and those it said before it had a part in it. */
  seen: number;
  owed: Changes[];
  leave: (() => void) | undefined;
}

/** A screen's address in the player, which serves it what an app does by itself (PRO-17). */
function playedAt(url: string, run: boolean, when: string | null): string {
  const asked = new URLSearchParams({ play: "1", ...(run && { run: "1" }), ...(when && { when }) });
  return `${url}${url.includes("?") ? "&" : "?"}${asked}`;
}

/**
 * A screen in its sandboxed frame. Run for real (`run`), it may also take the pointer, fill the
 * display and start its sound, no more (decision 0032): its address says so, since the policy it is
 * served with must allow what the frame does.
 */
export function PlayFrame({
  screen,
  state,
  part = "shown",
  when = null,
  back = false,
  onOpen,
  onWhen,
  onClose,
  onShown,
  onGone,
  place,
  title = screen.title,
  run = false,
  className,
  style,
}: {
  screen: Pick<PlayScreenDTO, "id" | "title" | "url" | "version">;
  /** What it shares with the other screens of its prototype. */
  state?: PlayState | undefined;
  /**
   * On show; coming, told what the others share while it is unseen; or held beside them, where it
   * waits its turn and changes nothing.
   */
  part?: "shown" | "coming" | "near";
  /** The state its page is to show (PRO-23). */
  when?: string | null;
  /** Shown again by the way back, as it was left. */
  back?: boolean;
  /** The person pressed a link of its page, by the file it names. */
  onOpen?: ((link: ScreenLink) => void) | undefined;
  /** Its page went to another of its states by itself. */
  onWhen?: ((when: string | null) => void) | undefined;
  /** Its page asks to be taken away, by a press or by Escape. */
  onClose?: (() => void) | undefined;
  /** It has its page, or never will. */
  onShown?: (() => void) | undefined;
  /** Its page is there no more. */
  onGone?: (() => void) | undefined;
  /** Told where its page stands, while it is on show. */
  place?: PlayPlace | undefined;
  /** Its name, the screen's own unless it is shown several times. */
  title?: string;
  run?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  // Its address is signed again as its hour turns, which alone would navigate the frame again.
  const url = useKeptUrl(playedAt(screen.url, run, when), `${screen.id} ${screen.version} ${run}`);
  const page = useRef<Page | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const followed = useEffectEvent((link: ScreenLink) => onOpen?.(link));
  const heard = useEffectEvent((message: ScreenMessage) => {
    if (message.type === "close" || message.type === "escape") onClose?.();
    else if (message.type === "shown" && part === "shown") onWhen?.(message.when);
    else if (message.type === "stands" && part === "shown" && message.at.w > 0 && message.at.h > 0)
      place?.stands(message.at);
  });
  const shown = useEffectEvent(() => onShown?.());
  const gone = useEffectEvent(() => onGone?.());
  /** Tells its page the part it has now. */
  const tune = useEffectEvent((one: Page) => {
    if (!one.ready) return;
    if (one.when !== when) {
      one.when = when;
      one.channel.tell({ type: "show", when });
    }
    if (part === "near") {
      one.leave?.();
      one.leave = undefined;
    } else if (!one.leave) {
      for (const changes of one.owed.splice(0)) state?.change(changes);
      one.leave = state?.join((values) =>
        one.channel.tell({ type: "state", seen: one.seen, values }),
      );
    }
    if (part === "shown" && !one.entered) {
      if (place) place.scroll = (x, y) => one.channel.tell({ type: "scroll", x, y });
      one.channel.tell({ type: "enter", back });
    }
    one.entered = part === "shown";
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: a frame's address is its document, and each has a channel of its own
  useEffect(() => {
    const channel = new ScreenChannel(
      (message) => {
        if (message.type === "open") {
          asked = { link: message, at: performance.now() };
          follow();
        } else if (message.type === "state") {
          one.seen = message.n;
          if (one.leave) state?.change(message.changes);
          // Loaded ahead of its turn, it changes nothing until it is shown, if it ever is.
          else if (one.owed.length < OWED) one.owed.push(message.changes);
        } else {
          if (message.type === "shown") one.when = message.when;
          heard(message);
        }
      },
      () => undefined,
    );
    const one: Page = {
      channel,
      ready: false,
      when: new URL(url, window.location.href).searchParams.get("when"),
      entered: false,
      seen: 0,
      owed: [],
      leave: undefined,
    };
    page.current = one;
    // Else two screens that open each other as they load would never let one be seen. A press and
    // its link come by two ways, either first.
    let asked: { link: ScreenLink; at: number } | null = null;
    let pressed = Number.NEGATIVE_INFINITY;
    let free = Number.NEGATIVE_INFINITY;
    let turn: ReturnType<typeof setTimeout> | undefined;
    const follow = () => {
      const now = performance.now();
      if (!asked || now - asked.at > CROSSED_MS || now - pressed > PRESS_MS) return;
      const { link } = asked;
      asked = null;
      pressed = Number.NEGATIVE_INFINITY;
      // The browser vouches for one press as long as it counts it: a page could spend it hundreds of
      // times. The last link pressed waits its turn.
      clearTimeout(turn);
      const go = () => {
        free = performance.now() + MOVE_MS;
        followed(link);
      };
      if (now >= free) go();
      else turn = setTimeout(go, free - now);
    };
    const listener = (event: MessageEvent) => {
      const own = frame.current?.contentWindow;
      if (!own || event.source !== own || !channel.admits()) return;
      if (event.data?.type === "boardy:act" && personIn(event)) {
        pressed = performance.now();
        follow();
      }
      if (event.data?.type !== "boardy:ready") return;
      channel.open(own);
      one.leave?.();
      Object.assign(one, { ready: true, entered: false, seen: 0, owed: [], leave: undefined });
      tune(one);
      shown();
    };
    window.addEventListener("message", listener);
    return () => {
      window.removeEventListener("message", listener);
      clearTimeout(turn);
      one.leave?.();
      channel.close();
      page.current = null;
      gone();
    };
  }, [url, run, state]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: told as what its page is to be changes
  useEffect(() => {
    if (page.current) tune(page.current);
  }, [part, when]);
  return (
    // Its rights hold from a navigation's start: changed on the same frame, `src` leaves under the
    // old ones. Another frame has its own from its first. Firefox and Safari give a sandboxed page,
    // which has no origin, only what every origin is given: `frame-src` holds the frame to ours.
    <iframe
      key={run ? "run" : "held"}
      ref={frame}
      src={url}
      title={title}
      onLoad={onShown}
      sandbox={run ? "allow-scripts allow-pointer-lock" : "allow-scripts"}
      allow={run ? "fullscreen *; autoplay *" : undefined}
      referrerPolicy="no-referrer"
      className={cn("block border-0 bg-card", className)}
      style={style}
    />
  );
}

/**
 * Whether the person just pressed in the page that sent this, which the browser alone can say
 * (decision 0032): of that very page where it does, else of the whole window, moments after a press.
 */
function personIn(event: MessageEvent & { userActivation?: UserActivation | null }): boolean {
  const said = "userActivation" in event ? event.userActivation : navigator.userActivation;
  return said?.isActive ?? false;
}
