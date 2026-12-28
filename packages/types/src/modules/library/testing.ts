import type { LibraryCardDTO } from "./dto";

/** A page of our library, as a list shows it. */
export const aReference = (id: string, more: Partial<LibraryCardDTO> = {}): LibraryCardDTO => ({
  id,
  title: `The page of ${id}`,
  site: id.charAt(0).toUpperCase() + id.slice(1),
  url: `https://${id}.example`,
  by: null,
  kinds: ["site"],
  types: ["landing"],
  device: "computer",
  style: [],
  colours: ["#112233"],
  width: 1200,
  height: 750,
  keep: [{ id: "title", label: "the giant title", area: { x: 10, y: 10, w: 40, h: 20 } }],
  pictures: {
    small: `/${id}-s.webp`,
    medium: `/${id}-m.webp`,
    large: `/${id}-l.webp`,
    phone: null,
  },
  data: null,
  ...more,
});
