/** The threads of `src` start without vitest: Node reads TypeScript, but asks for the extension. */
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (error) {
      if (!/^(?:\.|file:)/.test(specifier)) throw error;
      return next(`${specifier.replace(/\.js$/, "")}.ts`, context);
    }
  },
});
