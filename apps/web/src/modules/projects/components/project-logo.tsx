import type { ProjectLogoDTO } from "@app/types/modules/projects/dto";
import { useId } from "react";
import { inkOn } from "@/lib/color";
import { cn } from "@/lib/utils";

/** What a logo is drawn from: its colour, and its image when it has one. */
type LogoLook = Pick<ProjectLogoDTO, "color"> & { image?: string | null };

/**
 * A project's logo on a 22-unit square, its corners a share of its side so it reads the same at
 * every size: its image over its colour, or, with no image, its name's first letter, light or dark
 * by the colour. Decorative: the project's name always stands beside it, so it carries no name of
 * its own. `editable`, it shows under the pointer or the focus of the `group/logo` around it that
 * it can be replaced, the offer drawn in the logo's own corners.
 */
export function ProjectLogo({
  logo,
  name,
  editable,
  className,
}: {
  logo: LogoLook;
  /** The project's name, for its letter. */
  name: string;
  editable?: boolean;
  className?: string;
}) {
  const clip = useId();
  const [letter = ""] = name.trim();
  return (
    <svg aria-hidden="true" viewBox="0 0 22 22" className={cn("size-6 shrink-0", className)}>
      <clipPath id={clip}>
        <rect width="22" height="22" rx="6" />
      </clipPath>
      {logo.image ? (
        // Under an image the colour stands a hair inside the corners, or it would fringe them.
        <rect x="0.5" y="0.5" width="21" height="21" rx="5.5" fill={logo.color} />
      ) : (
        <rect width="22" height="22" rx="6" fill={logo.color} />
      )}
      {logo.image ? (
        <image
          href={logo.image}
          width="22"
          height="22"
          preserveAspectRatio="xMidYMid meet"
          clipPath={`url(#${clip})`}
        />
      ) : (
        <text
          x="11"
          y="11"
          textAnchor="middle"
          dominantBaseline="central"
          fontSize="11"
          fontWeight="600"
          fill={
            inkOn(logo.color) === "light"
              ? "var(--color-project-mark)"
              : "var(--color-avatar-foreground)"
          }
        >
          {letter.toLocaleUpperCase()}
        </text>
      )}
      {editable ? (
        <g className="opacity-0 transition-opacity duration-(--duration-fast) ease-out group-hover/logo:opacity-100 group-focus-visible/logo:opacity-100">
          <rect width="22" height="22" rx="6" fill="var(--foreground)" fillOpacity="0.55" />
          <path
            d="M11 13.5V7.5M8.5 10L11 7.5l2.5 2.5M7 15h8"
            fill="none"
            stroke="var(--background)"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      ) : null}
    </svg>
  );
}
