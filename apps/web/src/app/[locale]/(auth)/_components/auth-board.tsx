import Image from "next/image";
import { getTranslations } from "next-intl/server";

/** The screens shown, real pages of the landing's own board: their file, their size, their place. */
const SCREENS = [
  { file: "ride", width: 1200, height: 750, place: "col-span-3" },
  { file: "music", width: 800, height: 1421, place: "col-span-2 row-span-2 h-full object-cover" },
  { file: "court", width: 1200, height: 750, place: "col-span-3" },
] as const;

/**
 * What stands beside the sign-in on a computer: one sentence saying what a screen is, then a
 * corner of a board, a zone under its name with three screens in it and an agent's cursor on one.
 * A picture of the product, shown as it is: nothing in it is a control.
 */
export async function AuthBoard() {
  const t = await getTranslations("auth.aside");
  return (
    // What it shows is laid over it, out of the flow: the panel is as tall as the window leaves it,
    // never taller, so the page it stands on does not scroll; the board is cut where the panel ends.
    <aside className="relative m-3 hidden overflow-hidden rounded-window bg-backdrop lg:block">
      <div className="absolute inset-0 flex flex-col gap-10 p-10">
        <p className="max-w-md type-display text-backdrop-foreground">{t("statement")}</p>
        {/* A corner of the board: it runs past the panel's edge, as a board runs past its window. */}
        <div aria-hidden className="-me-24 flex flex-col items-start gap-3">
          <span className="rounded-item bg-(--color-project-violet) px-2 py-1 type-caption text-(--color-project-mark)">
            {t("zone")}
          </span>
          <div className="relative grid w-full grid-cols-5 gap-4 rounded-surface bg-card p-4">
            {SCREENS.map(({ file, width, height, place }) => (
              <Image
                key={file}
                src={`/images/auth/${file}.webp`}
                alt=""
                width={width}
                height={height}
                // Drawn at their size already: the optimiser would only store them a second time.
                unoptimized
                className={`w-full rounded-control shadow-raised ${place}`}
              />
            ))}
            <span className="absolute start-1/3 top-1/3 flex items-start gap-1">
              <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4 text-primary">
                <path d="M2 1.5l11.5 5-5 1.6-1.7 5z" fill="currentColor" />
              </svg>
              <span className="mt-3 rounded-item bg-primary px-2 py-1 type-caption text-primary-foreground">
                {t("agent")}
              </span>
            </span>
          </div>
        </div>
      </div>
    </aside>
  );
}
