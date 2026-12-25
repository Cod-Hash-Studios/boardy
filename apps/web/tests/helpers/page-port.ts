/**
 * A page's own window, which happy-dom lays out for no iframe, and the ports the board gives it:
 * each is handed to `onPort` as the page's script would receive it.
 */
export function pageWindow(frame: Element, onPort?: (port: MessagePort) => void) {
  const given: MessagePort[] = [];
  const own = new MessageChannel().port1;
  own.postMessage = (_data: unknown, _origin: unknown, ports?: MessagePort[]) => {
    for (const port of ports ?? []) {
      given.push(port);
      onPort?.(port);
    }
  };
  Object.defineProperty(frame, "contentWindow", { value: own, configurable: true });
  return { own, given };
}

/** A frame's page once loaded and heard ready by the board: the port it was given. */
export function readyPage(frame: HTMLIFrameElement): MessagePort {
  const { own, given } = pageWindow(frame);
  frame.dispatchEvent(new Event("load"));
  window.dispatchEvent(
    new MessageEvent("message", { data: { type: "boardy:ready" }, source: own }),
  );
  const [port] = given;
  if (!port) throw new Error("The page was given no port");
  return port;
}

/** Every message posted before is read: one posted after them, on a channel of its own, was. */
export const portsRead = () =>
  new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port2.onmessage = () => {
      port1.close();
      resolve();
    };
    port1.postMessage(null);
  });
