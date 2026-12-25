import { app } from "electron";
import { localeOf, MESSAGES } from "./messages";

/** Asked once the app is ready: Electron knows no language before. */
export const locale = () => localeOf(app.getLocale());
export const words = () => MESSAGES[locale()];
