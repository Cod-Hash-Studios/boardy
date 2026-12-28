import type { ComponentProps } from "react";
import { AheadLink } from "@/components/ahead-link";
import { TRANSITION } from "@/components/route-transition";
import "./home.css";

/** Over a row of the home: what it holds, and the way to the page that holds them all. */
export function HomeLine({
  id,
  title,
  all,
  href,
}: {
  /** Of the heading, which names the row's section. */
  id: string;
  title: string;
  all: string;
  href: ComponentProps<typeof AheadLink>["href"];
}) {
  return (
    <div className="home-line">
      <h2 id={id}>{title}</h2>
      <AheadLink href={href} transitionTypes={[...TRANSITION.tab]} className="home-all">
        {all}
      </AheadLink>
    </div>
  );
}
