/** Writes `/licences.txt`: whose code and fonts the pages carry. */

import { join } from "node:path";
import { noticesOf } from "@app/tooling/notices";

const web = join(import.meta.dir, "..");
await Bun.write(join(web, "public/licences.txt"), noticesOf([web]));
