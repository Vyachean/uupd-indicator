import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const uuid = "uupd-indicator@vyachean.github.io";
// Retain the historical source-directory name; only the built extension uses the new UUID.
const source = join(root, "uupd-indicator@projectbluefin.io");
const dist = join(root, "dist");
const output = join(dist, uuid);

mkdirSync(dist, { recursive: true });
const staging = mkdtempSync(join(dist, ".build-"));

try {
  execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "--outDir", staging], {
    cwd: root,
    stdio: "inherit",
  });
  for (const asset of ["metadata.json", "stylesheet.css"]) {
    cpSync(join(source, asset), join(staging, asset));
  }
  for (const asset of ["LICENSE", "NOTICE"]) {
    cpSync(join(root, asset), join(staging, asset));
  }
  const schema = "org.gnome.shell.extensions.uupd-indicator.gschema.xml";
  mkdirSync(join(staging, "schemas"));
  cpSync(join(source, "schemas", schema), join(staging, "schemas", schema));

  rmSync(output, { recursive: true, force: true });
  renameSync(staging, output);
} finally {
  rmSync(staging, { recursive: true, force: true });
}
