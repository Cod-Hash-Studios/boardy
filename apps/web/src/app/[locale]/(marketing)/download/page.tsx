import { Download } from "lucide-react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { PublicHeader } from "@/components/public-header";
import { buttonVariants } from "@/components/ui/button";
import { DESKTOP_RELEASE, desktopPackages } from "@/config/desktop-release";
import { publicEnv } from "@/config/env.public";
import { Link } from "@/i18n/navigation";
import { DOWNLOAD_PAGE } from "@/i18n/public-pages";
import { pageMetadata } from "@/lib/seo";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  return pageMetadata(DOWNLOAD_PAGE, (await params).locale);
}

export default async function DownloadPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("marketing.download");
  const app = publicEnv.appName;
  const { mac: macFiles } = desktopPackages(DESKTOP_RELEASE.mac);
  const windowsFiles = DESKTOP_RELEASE.windows && desktopPackages(DESKTOP_RELEASE.windows).windows;
  // A Mac names no chip of its own to a page, so both are offered, Apple's first.
  const mac = {
    id: "mac",
    title: t("mac.title"),
    needs: t("mac.needs"),
    files: [
      { label: t("mac.arm64"), href: macFiles.arm64 },
      { label: t("mac.x64"), href: macFiles.x64 },
    ],
    which: t("mac.which"),
    install: t("mac.install", { app }),
  };
  const windows = {
    id: "windows",
    title: t("windows.title"),
    ...(windowsFiles
      ? {
          needs: t("windows.needs"),
          files: [
            { label: t("windows.x64"), href: windowsFiles.x64 },
            { label: t("windows.arm64"), href: windowsFiles.arm64 },
          ],
          which: t("windows.which"),
          install: t("windows.install", { app }),
        }
      : {
          needs: t("windows.later"),
          files: [],
          which: t("windows.meanwhile", { app }),
          install: null,
        }),
  };
  const onWindows = (await headers()).get("user-agent")?.includes("Windows");

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-6xl flex-col gap-16 px-(--spacing-page) py-10">
      <PublicHeader />
      <div className="flex flex-col gap-12">
        <div className="flex max-w-(--container-reading) flex-col gap-(--spacing-stack)">
          {/* biome-ignore lint/performance/noImgElement: a drawing of 1 kB, nothing to optimise, where the component weighs 16 kB. */}
          <img src="/boardy.svg" alt="" width={64} height={64} className="mb-2" />
          <h1 className="type-display">{t("title", { app })}</h1>
          <p className="type-body text-muted-foreground">{t("description")}</p>
          <p className="type-body-strong md:hidden">{t("onPhone")}</p>
        </div>
        <div className="grid gap-(--spacing-section) md:grid-cols-2">
          {(onWindows ? [windows, mac] : [mac, windows]).map((system, place) => (
            <section
              key={system.id}
              aria-labelledby={system.id}
              className="flex flex-col gap-(--spacing-section) rounded-surface bg-card p-(--spacing-card)"
            >
              <div className="flex flex-col gap-1">
                <h2 id={system.id} className="type-title">
                  {system.title}
                </h2>
                <p className="type-body text-muted-foreground">{system.needs}</p>
              </div>
              {system.files.length > 0 ? (
                <ul className="flex flex-col items-start gap-(--spacing-stack)">
                  {system.files.map(({ label, href }, rank) => (
                    <li key={href}>
                      <a
                        href={href}
                        download
                        className={buttonVariants({
                          variant: place + rank === 0 ? "default" : "secondary",
                          size: "lg",
                        })}
                      >
                        <Download aria-hidden="true" data-icon="inline-start" />
                        {label}
                      </a>
                    </li>
                  ))}
                </ul>
              ) : (
                <Link
                  href="/dashboard"
                  className={buttonVariants({
                    variant: place === 0 ? "default" : "secondary",
                    size: "lg",
                    className: "self-start",
                  })}
                >
                  {t("browser")}
                </Link>
              )}
              <div className="type-body flex flex-col gap-1 text-muted-foreground">
                <p>{system.which}</p>
                {system.install && <p>{system.install}</p>}
              </div>
            </section>
          ))}
        </div>
        <div className="type-body flex flex-col gap-1 text-muted-foreground">
          <p>{t("account")}</p>
          <p>{t("updates", { version: DESKTOP_RELEASE.mac })}</p>
        </div>
      </div>
    </main>
  );
}
