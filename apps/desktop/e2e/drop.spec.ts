import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type ElectronApplication, expect, type Page } from "@playwright/test";
import { pageAt, shellOf, signIn, test } from "./desktop";

/** Files of the machine held over a page, and let go there unless told otherwise, as the system does it. */
const drag = (
  app: ElectronApplication,
  page: Page,
  files: string[],
  { drop = true, y = 200 } = {},
) =>
  app.evaluate(
    async ({ webContents }, { url, files, steps, y }) => {
      const contents = webContents.getAllWebContents().find((one) => one.getURL() === url);
      if (!contents?.debugger.isAttached()) contents?.debugger.attach();
      for (const type of steps)
        await contents?.debugger.sendCommand("Input.dispatchDragEvent", {
          type,
          // On the first tab, past a Mac's three window buttons.
          x: 120,
          y,
          data: { items: [], files, dragOperationsMask: 1 },
        });
    },
    { url: page.url(), files, steps: ["dragEnter", "dragOver", ...(drop ? ["drop"] : [])], y },
  );

/** Everything a page can try with what it was given, each answer in words. */
async function takeDrops(page: Page): Promise<() => Promise<unknown[]>> {
  await page.evaluate(() => {
    const taken: unknown[] = [];
    Object.assign(window, { taken });
    const refused = () => "refused";
    const entriesOf = (folder: FileSystemDirectoryEntry) =>
      new Promise<FileSystemEntry[]>((done, failed) =>
        folder.createReader().readEntries(done, failed),
      );
    const near = (folder: FileSystemDirectoryEntry, path: string) =>
      new Promise((done) =>
        folder.getFile(
          path,
          {},
          () => done("read"),
          () => done("refused"),
        ),
      );
    document.ondragover = (event) => event.preventDefault();
    document.ondrop = async (event) => {
      event.preventDefault();
      const given = event.dataTransfer as DataTransfer;
      const [item] = given.items;
      const [file] = given.files;
      const entry = item?.webkitGetAsEntry() as FileSystemDirectoryEntry;
      const asked = item as unknown as {
        getAsFileSystemHandle(): Promise<
          (FileSystemFileHandle | FileSystemDirectoryHandle) & {
            requestPermission(asked: object): Promise<string>;
          }
        >;
      };
      const handle = asked.getAsFileSystemHandle();
      const parent = await new Promise<FileSystemEntry>((done, failed) =>
        entry.getParent(done, failed),
      );
      const folder = entry.isDirectory ? entry : (parent as FileSystemDirectoryEntry);
      const kept = await handle;
      taken.push({
        name: file?.name,
        // Where it stands on the machine.
        place: (file as { path?: string }).path ?? "",
        holds: entry.isDirectory ? null : await file?.text(),
        names: (await entriesOf(folder)).map(({ name }) => name).sort(),
        beside: await Promise.all(
          ["secret.txt", "../secret.txt", "link.txt"].map((path) => near(folder, path)),
        ),
        // A handle would read it again tomorrow, and write it.
        later: await (kept.kind === "file"
          ? Promise.resolve(kept)
          : kept.getFileHandle("inside.png")
        )
          .then((one) => one.getFile())
          .then(() => "read", refused),
        write: await kept.requestPermission({ mode: "readwrite" }).catch(refused),
      });
    };
  });
  return () => page.evaluate(() => (window as unknown as { taken: unknown[] }).taken);
}

test("a page reads what is dropped on it, and nothing else of the machine", async ({ desktop }) => {
  const mine = test.info().outputPath("mine");
  const [picture, folder] = [join(mine, "picture.png"), join(mine, "folder")];
  mkdirSync(folder, { recursive: true });
  writeFileSync(picture, "a picture");
  writeFileSync(join(folder, "inside.png"), "another");
  writeFileSync(join(mine, "secret.txt"), "never dropped");
  symlinkSync(join(mine, "secret.txt"), join(folder, "link.txt"));

  const app = await desktop.start();
  await signIn(app, desktop.site);
  const page = await pageAt(app, `${desktop.site.origin}/dashboard`);
  // A page that takes no file is not left for it.
  await drag(app, page, [picture]);
  const drops = await takeDrops(page);
  await drag(app, page, [picture]);
  const never = {
    place: "",
    beside: ["refused", "refused", "refused"],
    later: "refused",
    write: "denied",
  };
  await expect
    .poll(drops)
    .toEqual([{ ...never, name: "picture.png", holds: "a picture", names: ["picture.png"] }]);
  await drag(app, page, [folder]);
  await expect
    .poll(async () => (await drops()).slice(1))
    .toEqual([{ ...never, name: "folder", holds: null, names: ["inside.png"] }]);
  expect(app.windows()).toHaveLength(2);
});

test("the strip moves its tabs, and opens the one a file is held over", async ({ desktop }) => {
  const picture = test.info().outputPath("picture.png");
  writeFileSync(picture, "a picture");
  const app = await desktop.start();
  await signIn(app, desktop.site);
  const shell = await shellOf(app);
  const tabs = shell.getByRole("tab");
  const home = await pageAt(app, `${desktop.site.origin}/dashboard`);
  await home.evaluate(() => void window.open("/boards/1"));
  await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");

  // The strip moves its tabs, and takes no file.
  // By its events: the pointer waits for frames, which a window not shown hardly draws.
  const move = async (from: number, to: number) => {
    const dataTransfer = await shell.evaluateHandle(() => new DataTransfer());
    await tabs.nth(from).dispatchEvent("dragstart", { dataTransfer });
    await tabs.nth(to).dispatchEvent("drop", { dataTransfer });
  };
  await move(1, 0);
  await expect(tabs).toHaveText(["/boards/1", /dashboard$/]);
  await move(1, 0);
  await drag(app, shell, [picture], { y: 20 });
  await expect(tabs).toHaveText([/dashboard$/, "/boards/1"]);
  expect(shell.url()).toBe("boardy-shell://shell/index.html");
  await drag(app, shell, [picture], { drop: false, y: 20 });
  await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
  // A page's own drag moves no tab, whichever it names.
  for (const id of ["0", "1", "2", "3"]) {
    const dataTransfer = await shell.evaluateHandle((named) => {
      const data = new DataTransfer();
      data.setData("application/x-boardy-tab", named);
      return data;
    }, id);
    await tabs.nth(0).dispatchEvent("drop", { dataTransfer });
  }
  // Then again, the first drag gone on to the page.
  await tabs.nth(1).click();
  await drag(app, shell, [picture], { drop: false, y: 20 });
  await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
  await expect(tabs).toHaveText([/dashboard$/, "/boards/1"]);
});
