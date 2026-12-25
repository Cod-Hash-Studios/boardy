import { createCn } from "cn/config";

/** Each role is a `@utility type-<role>` in `globals.css`. */
const TYPE_ROLES = [
  "display",
  "title",
  "heading",
  "body",
  "body-strong",
  "label",
  "caption",
  "numeric",
  "code",
];

/** Each role is a `--radius-<role>` in `globals.css`. */
const RADIUS_ROLES = ["item", "control", "surface", "window"];

/**
 * The app's one class merger, aware of the type ramp and the radius roles. A role replaces the size, weight, leading,
 * tracking and family before it, and a later size replaces the role. A later weight, leading or tracking stays beside it.
 * Import `cn` from here, never from the package.
 */
export const cn = createCn<"type-role">({
  extend: {
    theme: { radius: RADIUS_ROLES },
    // `focus-ring` (`globals.css`) is a ring width, like `ring-3`.
    classGroups: { "type-role": [{ type: TYPE_ROLES }], "ring-w": ["focus-ring"] },
    conflictingClassGroups: {
      "type-role": ["font-size", "font-weight", "leading", "tracking", "font-family"],
      "font-size": ["type-role"],
    },
  },
});
