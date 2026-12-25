import type { MetadataRoute } from "next";
import { publicEnv } from "@/config/env.public";

/** A manifest cannot read CSS variables. Keep the colours in step with `--background` and `--primary`. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: publicEnv.appName,
    short_name: publicEnv.appName,
    start_url: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#171717",
    icons: [{ src: "/boardy.svg", sizes: "any", type: "image/svg+xml" }],
  };
}
