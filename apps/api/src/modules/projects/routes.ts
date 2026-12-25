import { pathOf } from "@app/types";
import { moduleRoutes } from "../routing";
import {
  archiveProject,
  createProject,
  getProject,
  listProjects,
  readRules,
  updateProject,
  writeRules,
} from "./service";

/** HTTP only: each operation calls one use case in `./service.ts`. */
const { router, mount } = moduleRoutes("projects");

mount("GET /api/v1/projects", {
  summary: "The projects the caller may open",
  description:
    "Every live project to a member, by name; to a guest, those shared with them, or holding a board shared with them. Each with its figures and the caller's access.",
  errors: ["NO_ACTIVE_ORGANIZATION"],
  handler: ({ caller }) => listProjects(caller),
});

mount("POST /api/v1/projects", {
  summary: "Make a project",
  description:
    "A name and a logo: a colour, and over it an image sent as a `data:` URL, or the own icon of a `site`, which the API reads from the public web. Its home opens empty. Refused past the organization's 500 live projects.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "PROJECT_LIMIT_REACHED",
    "LOGO_IMAGE_REFUSED",
    "SITE_ICON_NOT_FOUND",
  ],
  handler: async ({ caller, input: { json } }) => {
    const data = await createProject(caller, json);
    return { data, location: pathOf("/api/v1/projects/{id}", { id: data.id }) };
  },
});

mount("GET /api/v1/projects/{id}", {
  summary: "A project",
  description:
    "Its name, its logo, its figures and the caller's access, `null` for a guest who sees it through a board. One the caller may not reach answers 404.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "PROJECT_NOT_FOUND"],
  handler: ({ caller, input: { param } }) => getProject(caller, param.id),
});

mount("PATCH /api/v1/projects/{id}", {
  summary: "Rename a project or change its logo",
  description:
    "By who may edit it, against the revision read. A logo's `image` replaces it, `null` takes it away, a `site` reads that site's own icon; left out, the image stays.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "PROJECT_NOT_FOUND",
    "LOGO_IMAGE_REFUSED",
    "SITE_ICON_NOT_FOUND",
  ],
  handler: ({ caller, input: { param, json }, revision }) =>
    updateProject(caller, param.id, revision, json),
});

mount("DELETE /api/v1/projects/{id}", {
  summary: "Delete a project",
  description:
    "Into the archives with its boards, for 30 days; it answers no one meanwhile, its shares kept for its restore.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "FORBIDDEN", "PROJECT_NOT_FOUND"],
  handler: ({ caller, input: { param } }) => archiveProject(caller, param.id),
});

mount("GET /api/v1/projects/{id}/rules", {
  summary: "A project's design rules",
  description:
    "The text its agents read in their brief as `rules.md`, and its SHA-256; empty and `null` while none is written. Read by who the project itself is open to, not by a guest of one of its boards.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "PROJECT_NOT_FOUND"],
  handler: ({ caller, input: { param } }) => readRules(caller, param.id),
});

mount("PUT /api/v1/projects/{id}/rules", {
  summary: "Write a project's design rules",
  description:
    "Whole, at most 4096 bytes, by who may edit the project; empty, they are taken away. With `base`, the SHA-256 they were read with, another write since is refused 412 `REVISION_CHANGED`.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "PROJECT_NOT_FOUND",
    "REVISION_CHANGED",
  ],
  handler: ({ caller, input: { param, json } }) => writeRules(caller, param.id, json),
});

export { router as projectsRoutes };
