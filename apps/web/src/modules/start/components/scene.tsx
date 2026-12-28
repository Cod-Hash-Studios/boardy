import type { ReactNode } from "react";
import { Logo } from "@/components/logo";
import "./scene.css";

/** A page of the arrival, light or dark as the app: Boardy's name at its head, one question under it. */
export function Scene({
  aside,
  bare = false,
  behind,
  children,
}: {
  aside?: ReactNode;
  /** The page heads itself: nothing stands over it. */
  bare?: boolean;
  /** What stands behind it all, to the window's edges. */
  behind?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="scene scene-page">
      {behind}
      {!bare && (
        <div className="scene-top">
          <Logo className="scene-logo" />
          <div className="ms-auto flex items-center gap-6">{aside}</div>
        </div>
      )}
      {children}
    </div>
  );
}
