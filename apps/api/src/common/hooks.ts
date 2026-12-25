/**
 * A function another module provides, filled by `registerModuleHooks()` in
 * every process. Reading an unfilled hook throws, and the boot refuses to
 * finish with one empty, so nothing silently does less.
 *
 *     // modules/auth/index.ts
 *     export const accountDeletionHook = defineHook<(userId: string) => Promise<void>>(
 *       "auth.accountDeletion",
 *     );
 *     // modules/auth/service.ts
 *     await accountDeletionHook.get()(userId);
 */
export interface Hook<F> {
  readonly name: string;
  set: (fn: F) => void;
  get: () => F;
}

const declared = new Map<string, { filled: () => boolean }>();

export function defineHook<F>(name: string): Hook<F> {
  if (declared.has(name)) throw new Error(`The hook "${name}" is declared twice.`);
  let fn: F | undefined;
  declared.set(name, { filled: () => fn !== undefined });
  return {
    name,
    set: (value) => {
      fn = value;
    },
    get: () => {
      if (fn === undefined) {
        throw new Error(
          `The hook "${name}" was never filled: registerModuleHooks() in src/hooks.ts fills it, and every process calls it at boot.`,
        );
      }
      return fn;
    },
  };
}

export function unfilledHooks(): string[] {
  return [...declared].filter(([, hook]) => !hook.filled()).map(([name]) => name);
}
