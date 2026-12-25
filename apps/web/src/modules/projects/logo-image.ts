import { PROJECT_LIMITS } from "@app/types/modules/projects/limits";

/** The side a logo's image is drawn down to: twice the largest size a logo is shown at. */
const SIDE = 128;

/** A `data:` URL's weight in bytes, from its base64. */
const bytesOf = (url: string) => Math.floor(((url.length - url.indexOf(",") - 1) * 3) / 4);

/**
 * A picture a person chose, as a logo keeps it: drawn whole into a square of at most 128px, its
 * ratio kept and what it leaves bare transparent, then written as WebP, PNG where the browser
 * writes none. Whatever the file was, a vector too, what leaves is a raster the browser drew.
 * `null` when the file is no picture the browser reads, or one that stays too heavy.
 */
export async function logoImageFrom(file: Blob): Promise<string | null> {
  const address = URL.createObjectURL(file);
  try {
    const picture = new Image();
    picture.src = address;
    await picture.decode();
    const largest = Math.max(picture.naturalWidth, picture.naturalHeight);
    if (largest === 0) return null;
    const side = Math.min(SIDE, largest);
    const canvas = document.createElement("canvas");
    canvas.width = side;
    canvas.height = side;
    const context = canvas.getContext("2d");
    if (!context) return null;
    const scale = side / largest;
    const width = picture.naturalWidth * scale;
    const height = picture.naturalHeight * scale;
    context.imageSmoothingQuality = "high";
    context.drawImage(picture, (side - width) / 2, (side - height) / 2, width, height);
    for (const quality of [0.9, 0.7, 0.5]) {
      const url = canvas.toDataURL("image/webp", quality);
      if (bytesOf(url) <= PROJECT_LIMITS.logoImageBytes) return url;
    }
    return null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(address);
  }
}
