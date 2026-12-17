import { defineConfig } from "oxfmt";
import ultracite from "ultracite/oxfmt";

export default defineConfig({
  ...ultracite,
  // Carried over from the project's former .prettierrc.
  printWidth: 110,
});
