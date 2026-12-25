import { defineConfig } from "tsdown";

export default defineConfig({
  // One output file per source file: the admin entry has "use client" modules, and the email
  // editor is loaded lazily from its own file.
  entry: ["src/index.ts", "src/admin/index.ts", "src/mail-thread.ts"],
  unbundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2023",
  dts: true,
  sourcemap: true,
  clean: true,
  // Directives are kept by `unbundle`; the warning does not apply.
  inputOptions: { checks: { moduleLevelDirective: false } },
  // publint runs after the CSS build, in the `build` script.
  publint: false,
});
