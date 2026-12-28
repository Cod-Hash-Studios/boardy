#!/usr/bin/env bun
/** Fetches Claude Code as pinned, for the image's build: `bun scripts/fetch-claude.ts <file>`. */
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { isPinned, PINNED } from "../src/pinned";

const [to] = process.argv.slice(2);
if (!to) throw new Error("Name the file to write");
const answer = await fetch(PINNED.address);
if (!answer.ok) throw new Error(`${PINNED.address} answered ${answer.status}`);
await mkdir(dirname(to), { recursive: true });
await writeFile(`${to}.part`, await answer.bytes(), { mode: 0o755 });
if (!(await isPinned(`${to}.part`, PINNED.sum)))
  throw new Error(`${PINNED.address} is not the file pinned in src/pinned.json`);
await rename(`${to}.part`, to);
console.log(`Claude Code ${PINNED.version}, as published`);
