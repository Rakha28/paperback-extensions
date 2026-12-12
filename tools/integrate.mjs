// Copies the built 0.9 bundles into the workspace extension folders, backing up the 0.8 sources.
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const bundlesDir = path.join(root, "bundles");
const EXTENSIONS = ["HiperDex", "MadaraDex", "Mangahub", "McReader", "WebtoonXYZ"];

function copyFile(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
  console.log("copied " + path.relative(root, from) + " -> " + path.relative(root, to));
}

for (const name of EXTENSIONS) {
  const bundleDir = path.join(bundlesDir, name);
  const targetDir = path.join(root, name);
  for (const file of ["index.js", "info.json", "static/icon.png"]) {
    if (!fs.existsSync(path.join(bundleDir, file))) throw new Error("missing bundle file " + file + " for " + name);
  }
  const legacySource = path.join(targetDir, "source.js");
  const backup = path.join(targetDir, "source.0.8.js");
  if (fs.existsSync(legacySource)) {
    if (fs.existsSync(backup)) throw new Error("refusing to overwrite existing backup " + backup);
    fs.renameSync(legacySource, backup);
    console.log("backed up " + path.relative(root, legacySource) + " -> " + path.relative(root, backup));
  }
  copyFile(path.join(bundleDir, "index.js"), path.join(targetDir, "index.js"));
  copyFile(path.join(bundleDir, "info.json"), path.join(targetDir, "info.json"));
  // whole static dir: icons plus any runtime assets (e.g. the Mangahub placeholder cover)
  fs.cpSync(path.join(bundleDir, "static"), path.join(targetDir, "static"), { recursive: true });
  console.log("synced " + name + "/static/ from bundles/" + name + "/static/");
}

console.log("integration complete");
