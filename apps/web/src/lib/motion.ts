/**
 * The motion a finger drives, on the tokens of `globals.css`: a spring in Apple's terms — a damping ratio and a response in
 * seconds — solved in closed form, so it starts from where the view is and
 * at the finger's velocity, and can be grabbed again at any frame.
 */

export interface Spring {
  damping: number;
  /** Seconds: how quickly it reaches its target, not how long it lasts. */
  response: number;
}

export interface MotionTokens {
  spring: Spring;
  flick: Spring;
  /** A share of the view's width. */
  dismissDistance: number;
  /** Pixels per second toward the edge. */
  dismissVelocity: number;
  /** Milliseconds: the fade that stands for a move under reduced motion. */
  fade: number;
  /** The entrance curve that fade runs on. */
  fadeEasing: string;
}

/**
 * Where a spring released at `from` toward `to` at `velocity` (px/s) stands
 * after `t` seconds, and how fast it moves there.
 */
export function springState(
  spring: Spring,
  from: number,
  to: number,
  velocity: number,
  t: number,
): { value: number; velocity: number } {
  const omega = (2 * Math.PI) / spring.response;
  const x0 = from - to;
  if (spring.damping >= 1) {
    const decay = Math.exp(-omega * t);
    const b = velocity + omega * x0;
    return {
      value: to + (x0 + b * t) * decay,
      velocity: (b - omega * (x0 + b * t)) * decay,
    };
  }
  const zeta = spring.damping;
  const omegaD = omega * Math.sqrt(1 - zeta * zeta);
  const decay = Math.exp(-zeta * omega * t);
  const b = (velocity + zeta * omega * x0) / omegaD;
  const cos = Math.cos(omegaD * t);
  const sin = Math.sin(omegaD * t);
  const x = decay * (x0 * cos + b * sin);
  return {
    value: to + x,
    velocity: -zeta * omega * x + decay * (-x0 * omegaD * sin + b * omegaD * cos),
  };
}

/**
 * A spring from 0 to 1 at rest, sampled over `window` seconds as a CSS
 * `linear()` curve, scaled so it ends on 1: what `--ease-spring` holds.
 */
export function springCurve(spring: Spring, window: number, samples = 20): string {
  const end = springState(spring, 0, 1, 0, window).value;
  const points = Array.from({ length: samples + 1 }, (_, index) =>
    Number((springState(spring, 0, 1, 0, (window * index) / samples).value / end).toFixed(3)),
  );
  return `linear(${points.join(", ")})`;
}

export interface Sample {
  x: number;
  /** Milliseconds, the event's `timeStamp`. */
  t: number;
}

/** How far back a release looks for the finger's velocity. */
const VELOCITY_WINDOW = 100;

/** The finger's velocity at release, px/s, over its last 100 ms of moves. */
export function releaseVelocity(samples: readonly Sample[]): number {
  const last = samples.at(-1);
  if (!last) return 0;
  const first = samples.find((sample) => last.t - sample.t <= VELOCITY_WINDOW) ?? last;
  const elapsed = last.t - first.t;
  return elapsed > 0 ? ((last.x - first.x) / elapsed) * 1000 : 0;
}

/**
 * Whether a view released `offset` px to the right at `velocity` px/s
 * leaves: past the distance, or thrown fast enough toward the edge, unless
 * the finger was already bringing it back.
 */
export function shouldDismiss(
  { offset, velocity, width }: { offset: number; velocity: number; width: number },
  tokens: Pick<MotionTokens, "dismissDistance" | "dismissVelocity">,
): boolean {
  if (offset <= 0 || velocity < -tokens.dismissVelocity) return false;
  return velocity >= tokens.dismissVelocity || offset >= width * tokens.dismissDistance;
}

/** Past a boundary, the view follows less the further it goes, as a real thing slows before it stops. */
export function rubberband(overshoot: number, dimension: number, constant = 0.55): number {
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

/** The opacity of a view dragged `offset` px: 1 in place, 0.6 a whole width away. */
export function dragOpacity(offset: number, width: number): number {
  if (width <= 0) return 1;
  return 1 - 0.4 * Math.min(Math.max(offset / width, 0), 1);
}

function number(styles: CSSStyleDeclaration, name: string): number {
  const value = Number.parseFloat(styles.getPropertyValue(name));
  if (Number.isNaN(value)) throw new Error(`globals.css declares no ${name}`);
  return value;
}

/** The tokens as `globals.css` declares them on the document, their one home. */
export function readMotionTokens(root: Element = document.documentElement): MotionTokens {
  const styles = getComputedStyle(root);
  return {
    spring: {
      damping: number(styles, "--spring-damping"),
      response: number(styles, "--spring-response"),
    },
    flick: {
      damping: number(styles, "--spring-flick-damping"),
      response: number(styles, "--spring-flick-response"),
    },
    dismissDistance: number(styles, "--dismiss-distance"),
    dismissVelocity: number(styles, "--dismiss-velocity"),
    fade: number(styles, "--duration-base"),
    fadeEasing: styles.getPropertyValue("--ease-out").trim() || "ease",
  };
}
