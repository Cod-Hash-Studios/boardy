import {
  getPackageFiles,
  getPackageIndex,
  getScreenPackages,
} from "@app/data/modules/screens/service";

/**
 * A board's reads of its screens' pages kept on the machine, in
 * the organization the board is open in: what the board's engine asks the API for, outside any
 * query, since what they answer lives in the machine's store (`lib/kept-screens.ts`).
 */
export function screenPackageSource(boardId: string, organization: string) {
  const options = { organization };
  return {
    packages: (ids: readonly string[], ahead: boolean) =>
      getScreenPackages(boardId, ids, ahead, options),
    index: (held?: Awaited<ReturnType<typeof getPackageIndex>>) =>
      getPackageIndex(boardId, options, held),
    files: (paths: readonly string[], ahead: boolean) =>
      getPackageFiles(boardId, paths, ahead, options),
  };
}
