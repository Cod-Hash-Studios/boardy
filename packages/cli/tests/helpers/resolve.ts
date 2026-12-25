import { registerHooks } from "node:module";

/**
 * Loaded before the tests (`--import`), so a test reads `@app/types`' own patterns: that package's
 * files import their siblings without an extension, which Node's resolver refuses. The CLI's
 * sources import none of it at run time.
 */
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (error) {
      if (!specifier.startsWith(".") || /\.[a-z]+$/.test(specifier)) throw error;
      return next(`${specifier}.ts`, context);
    }
  },
});
