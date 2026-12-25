import { ChevronLeft } from "lucide-react";
import { type ComponentProps, Fragment, type ReactNode, ViewTransition } from "react";
import { TRANSITION } from "@/components/route-transition";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Link } from "@/i18n/navigation";

export interface Crumb {
  label: ReactNode;
  href: ComponentProps<typeof Link>["href"];
}

/**
 * The top of every app screen, holding the page's one `h1`: on a computer
 * the bar across the top of the panel, of the header's height and held
 * there as the page scrolls: the screens above it, quiet, then the title,
 * its description beside it on one line, and the actions at its right.
 * On a phone it flows above the content under the app's header, its
 * actions wrapping below a long translated title, and the breadcrumb
 * shrinks to a back link: the full trail would wrap, and the last crumb
 * repeats the title. In the settings' surface it is the section's title,
 *.
 */
export function PageHeader({
  title,
  description,
  actions,
  parents,
  titleTransition,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** From the top down. */
  parents?: Crumb[];
  /** The name the title shares with the element it was opened from, which a view transition flies it from. */
  titleTransition?: string;
}) {
  return (
    <header
      data-slot="page-header"
      className="flex flex-col gap-(--spacing-stack) px-(--spacing-page) pt-(--spacing-form) md:sticky md:top-0 md:z-10 md:h-(--size-header) md:scroll-shadow md:flex-row md:items-center md:gap-2 md:rounded-t-window md:bg-background md:px-(--spacing-page-wide) md:pt-0"
    >
      {parents?.length ? <Trail parents={parents} /> : null}
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-2 gap-y-(--spacing-stack)">
        <div className="flex min-w-0 flex-col gap-1 md:flex-row md:items-center md:gap-3">
          <h1 className="type-title md:shrink-0">
            {titleTransition ? (
              <ViewTransition name={titleTransition} share="morph" default="none">
                <span className="inline-block">{title}</span>
              </ViewTransition>
            ) : (
              title
            )}
          </h1>
          {description ? (
            <div className="type-body text-muted-foreground md:min-w-0 md:truncate">
              {description}
            </div>
          ) : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </header>
  );
}

function Trail({ parents }: { parents: Crumb[] }) {
  const back = parents.length - 1;
  return (
    <Breadcrumb>
      <BreadcrumbList>
        {parents.map(({ label, href }, index) => (
          <Fragment key={JSON.stringify(href)}>
            <BreadcrumbItem className={index === back ? undefined : "max-md:hidden"}>
              <BreadcrumbLink asChild>
                <Link
                  href={href}
                  transitionTypes={[...TRANSITION.back]}
                  className="relative touch-target inline-flex items-center gap-1"
                >
                  {index === back ? <ChevronLeft aria-hidden className="size-4 md:hidden" /> : null}
                  {label}
                </Link>
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator className="max-md:hidden" />
          </Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  );
}
