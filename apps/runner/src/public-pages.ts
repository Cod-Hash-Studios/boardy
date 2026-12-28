import { lookup } from "node:dns/promises";
import { isPublicAddress } from "@app/utils/public-address";

/** Every address a name resolves to; none for a name that does not. */
export type Resolve = (host: string) => Promise<readonly string[]>;

export const resolveName: Resolve = async (host) =>
  (await lookup(host, { all: true, verbatim: true })).map(({ address }) => address);

/**
 * The pages a person pasted that stand on the public internet. The program opens them from this
 * machine, by their host: one that leads inside our network is left out. A name may answer
 * otherwise a moment later, so the network shuts the private ranges too.
 */
export async function publicPages(links: readonly string[], resolve: Resolve): Promise<string[]> {
  const kept = await Promise.all(
    links.map(async (link) => {
      const { protocol, hostname, port, username, password } = new URL(link);
      if (protocol !== "https:" || port || username || password) return [];
      // A name with a dot, never an address.
      if (!/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/i.test(hostname)) return [];
      const found = await resolve(hostname).catch(() => []);
      return found.length > 0 && found.every(isPublicAddress) ? [link] : [];
    }),
  );
  return kept.flat();
}
