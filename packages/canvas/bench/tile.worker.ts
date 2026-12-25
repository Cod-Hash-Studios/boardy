import { cutTiles, fetchPicture } from "../src/render/tile-cutter";

cutTiles(async (picture) => createImageBitmap(await fetchPicture(picture)));
