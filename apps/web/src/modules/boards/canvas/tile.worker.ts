/** The worker the board's images are read and cut in: a file of this app, the one its bundler can find. */
import { cutTiles, fetchPicture } from "@app/canvas/render/tile-cutter";
import { keptPictures } from "@/lib/kept-pictures";
import { type AheadMessage, KeptCopies } from "./kept-copies";

const copies = new KeptCopies(keptPictures(), fetchPicture);

cutTiles((picture) => copies.read(picture));
self.addEventListener("message", ({ data }: MessageEvent<Partial<AheadMessage>>) => {
  if (data.ahead) copies.ahead(data.ahead);
});
