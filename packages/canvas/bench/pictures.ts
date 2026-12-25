import type { Picture } from "../src/render/tiles";

/** The widths the server draws a screen at: its thumbnail, its image from afar, its large image. */
const WIDTHS = [192, 640, 1280];
const RATIO = 900 / 1440;

/** Some made-up pages, each at the server's widths, as the images it would answer. */
export async function trialPictures(designs: number): Promise<Picture[][]> {
  return Promise.all(
    Array.from({ length: designs }, async (_, design) =>
      Promise.all(
        WIDTHS.map(async (width) => {
          const blob = await drawPage(design, width);
          return { url: URL.createObjectURL(blob), width };
        }),
      ),
    ),
  );
}

function drawPage(design: number, width: number): Promise<Blob> {
  const canvas = new OffscreenCanvas(width, Math.round(width * RATIO));
  const ink = canvas.getContext("2d");
  if (!ink) throw new Error("no 2D canvas");
  ink.scale(width / 1440, width / 1440);
  const hue = (design * 47) % 360;
  ink.fillStyle = "#fff";
  ink.fillRect(0, 0, 1440, 900);
  ink.fillStyle = `hsl(${hue} 45% 32%)`;
  ink.fillRect(0, 0, 240, 900);
  ink.font = "600 28px system-ui";
  ink.fillText(`Page ${design + 1}`, 290, 70);
  ink.font = "14px system-ui";
  for (let row = 0; row < 18; row++) {
    ink.fillStyle = row % 2 ? "#fafafa" : `hsl(${hue} 40% 95%)`;
    ink.fillRect(290, 110 + row * 42, 1100, 38);
    ink.fillStyle = "#333";
    ink.fillText(
      `Row ${row + 1} of the page's table, its text small enough to blur`,
      306,
      134 + row * 42,
    );
  }
  return canvas.convertToBlob({ type: "image/webp", quality: 0.8 });
}
