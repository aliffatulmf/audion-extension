import { resolve } from "node:path";

// Runs a script's entry point only when Node executes it, not when a test imports it.
// `module` is the caller's own import.meta.filename: it differs per module.
export const runIfMain = (module: string, main: () => Promise<void>): Promise<void> | undefined => {
  const [, entry] = process.argv;
  if (!entry || resolve(entry) !== module) {
    return;
  }
  return (async () => {
    try {
      await main();
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  })();
};
