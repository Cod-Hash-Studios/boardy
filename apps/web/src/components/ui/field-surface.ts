/**
 * A text field's look, the one every field of the kit reads (`Input`,
 * `Textarea`, `SelectTrigger`): the field, its fill (`--input-fill`, the same in every state) inside
 * a 1px outline (`field-indicator`, `--color-field-edge`): a soft line between
 * the fill and `--input`, the owner's choice of 2026-12-09 over the 3:1 edge
 * WCAG 1.4.11 asks of a field at rest, which read as a hard box around every
 * field. Under the pointer the outline darkens past 3:1; focused it is
 * `--primary` beside the focus ring every control keeps; refused,
 * `--destructive-text`, its sentence under the field. The geometry —
 * height (`--size-input`, the preset's density), the text inset (`px-3`,
 * 12px from the field's edge on every field, a select's chevron side `pr-2`)
 * and the text — stays each primitive's.
 */
const PAINT =
  "rounded-control field-indicator border-field-edge bg-input-fill transition-[color,background-color,border-color] outline-none not-aria-invalid:hover:border-muted-foreground";

/** For a field that takes the focus itself. */
export const FIELD_SURFACE = `${PAINT} focus-visible:border-primary focus-visible:focus-ring focus-visible:ring-ring aria-invalid:border-destructive-text aria-invalid:focus-ring aria-invalid:ring-destructive-ring`;

/** A frame around a field that takes the focus inside it: a combobox's search field. */
export const FIELD_SURFACE_WITHIN = `${PAINT} focus-within:border-primary focus-within:focus-ring focus-within:ring-ring`;

/**
 * One slot of a code typed into slots (`CodeSlots`): a field's look, each
 * slot's state given by the one field under them, the slot that takes the
 * next digit marked as a focused field is, and every slot refused with it.
 */
export const CODE_SLOT = `${PAINT} data-active:border-primary data-active:focus-ring data-active:ring-ring data-invalid:border-destructive-text`;
