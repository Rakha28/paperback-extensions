// Regression guard for browser-only globals in the Paperback app JS runtime.
//
// The user-found bug: MadaraDex home shelves crashed on scroll with
// "Can't find variable: URLSearchParams" because src/MadaraDex/models.ts used
// URLSearchParams to build /all/ listing URLs. The app does not define it.
// The fixture harness used to inject URLSearchParams into the extension VM, which
// hid the bug; tools/verify/runtime.mjs no longer does. These checks keep both
// sides honest:
//   1. the verifier runtime must not inject URLSearchParams (harness fidelity);
//   2. no extension source (src/**/*.ts) may reference it in executable code;
//   3. no built bundle (bundles/*/index.js) may reference it at all.
//
// A comment that merely documents the restriction is not executable code; the source
// check reports such mentions separately instead of failing on them.

import fs from "node:fs";
import path from "node:path";
import { check, assert, assertEqual } from "./runtime.mjs";

const EXTENSION_NAMES = ["HiperDex", "MadaraDex", "WebtoonXYZ", "Mangahub", "McReader", "ManhwaToon", "ManhwaClub", "NovelBuddy", "ToonTop"];

function listTypeScriptFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listTypeScriptFiles(full, out);
    else if (entry.name.endsWith(".ts")) out.push(full);
  }
  return out;
}

// Blank out /* ... */ blocks while keeping the line count stable.
function blankBlockComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "));
}

// Returns the executable (non-comment) occurrences of URLSearchParams in a source file.
function executableOccurrences(source) {
  const masked = blankBlockComments(source);
  const findings = [];
  masked.split("\n").forEach((line, index) => {
    if (line.indexOf("URLSearchParams") === -1) return;
    const trimmed = line.trim();
    if (trimmed.startsWith("//") || trimmed.startsWith("*")) return;
    findings.push("line " + (index + 1) + ": " + trimmed);
  });
  return findings;
}

export function verifyRuntimeCompatibility(root) {
  check("Compat: verify runtime does not inject URLSearchParams into the extension VM", () => {
    const runtimePath = path.join(root, "tools", "verify", "runtime.mjs");
    const source = fs.readFileSync(runtimePath, "utf8");
    const match = /vm\.createContext\(\{([\s\S]*?)\}\);/u.exec(source);
    assert(match, "could not locate the vm.createContext({ ... }) block in tools/verify/runtime.mjs");
    const executable = executableOccurrences(match[1]);
    assertEqual(
      executable.length,
      0,
      "runtime.mjs still passes URLSearchParams into the extension VM context: " + executable.join(" | "),
    );
    return true;
  });

  check("Compat: extension sources contain no executable URLSearchParams references", () => {
    const files = listTypeScriptFiles(path.join(root, "src"));
    assert(files.length > 0, "no TypeScript sources found under src/");
    const offenders = [];
    const commentOnly = [];
    for (const file of files) {
      const relative = path.relative(root, file);
      const source = fs.readFileSync(file, "utf8");
      const findings = executableOccurrences(source);
      if (findings.length > 0) offenders.push(relative + " (" + findings.join("; ") + ")");
      else if (source.indexOf("URLSearchParams") !== -1) commentOnly.push(relative);
    }
    if (commentOnly.length > 0) {
      console.log(
        "  note: URLSearchParams is mentioned only in comments (not executable) in: " + commentOnly.join(", "),
      );
    }
    assertEqual(offenders.length, 0, "extension source uses URLSearchParams: " + offenders.join(" | "));
    return { files: files.length, commentOnly };
  });

  check("Compat: built bundles contain no URLSearchParams references", () => {
    const bundlesDir = path.join(root, "bundles");
    const offenders = [];
    for (const name of EXTENSION_NAMES) {
      const file = path.join(bundlesDir, name, "index.js");
      assert(fs.existsSync(file), "missing bundle " + name + "/index.js");
      const source = fs.readFileSync(file, "utf8");
      if (source.indexOf("URLSearchParams") !== -1) {
        offenders.push(name + " at offset " + source.indexOf("URLSearchParams"));
      }
    }
    assertEqual(offenders.join(", "), "", "bundles reference URLSearchParams");
    return EXTENSION_NAMES.length;
  });
}
