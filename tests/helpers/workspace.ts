import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Runs a test against a throwaway directory, named after the suite that uses it.
export const withWorkspace = async <T>(
  prefix: string,
  run: (directory: string) => Promise<T>
): Promise<T> => {
  const directory = await mkdtemp(join(tmpdir(), prefix));
  try {
    return await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};
