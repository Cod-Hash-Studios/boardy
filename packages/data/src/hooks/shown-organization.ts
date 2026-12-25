"use client";

import { createContext } from "react";

/**
 * The organization a surface shows, given by the surface itself: two tabs show two of them, whichever
 * the session holds (decision 0039). `undefined` where no surface gives one, a page out of the app.
 */
export const ShownOrganization = createContext<string | null | undefined>(undefined);
