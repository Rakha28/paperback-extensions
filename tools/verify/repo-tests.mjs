import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { check, assert, assertEqual } from "./runtime.mjs";

const EXTENSIONS = ["HiperDex", "MadaraDex", "ManhwaToon", "ManhwaClub", "ToonTop", "Mangahub", "McReader", "NovelBuddy", "WebtoonXYZ"];
// These sources declare the Cloudflare bypass intent. ToonTop and ManhwaClub store bypass cookies but have no settings row.
const CLOUDFLARE_SOURCES = new Set(["HiperDex", "MadaraDex", "Mangahub", "McReader", "ToonTop", "ManhwaClub", "WebtoonXYZ"]);
const REPOSITORY_NAME = "Paperback Extensions (0.9)";

export function verifyRepo(root, finalMode) {
  const bundlesDir = path.join(root, "bundles");
  const versioningPath = path.join(bundlesDir, "versioning.json");
  let versioning = null;

  check("Repo: bundles/versioning.json is valid JSON", () => {
    versioning = JSON.parse(fs.readFileSync(versioningPath, "utf8"));
    return versioning;
  });
  if (!versioning) return;

  check("Repo: builtWith toolchain/types recorded", () => {
    assert(versioning.builtWith, "missing builtWith");
    const typesVersion = JSON.parse(fs.readFileSync(path.join(root, "node_modules", "@paperback", "types", "package.json"), "utf8")).version;
    assert(versioning.builtWith.toolchain, "missing toolchain version");
    assertEqual(versioning.builtWith.types, typesVersion, "builtWith.types matches installed types");
    return versioning.builtWith;
  });

  check("Repo: exactly the expected sources", () => {
    const ids = versioning.sources.map((source) => source.id).sort();
    assertEqual(ids.join(","), [...EXTENSIONS].sort().join(","), "source ids");
    assertEqual(versioning.repository.name, REPOSITORY_NAME, "repository name");
    return ids;
  });

  for (const name of EXTENSIONS) {
    const dir = path.join(bundlesDir, name);
    check("Repo: " + name + " bundle files exist", () => {
      for (const file of ["index.js", "info.json", "static/icon.png"]) {
        assert(fs.existsSync(path.join(dir, file)), "missing " + file);
      }
      return true;
    });
    check("Repo: " + name + " index.js is valid JavaScript", () => {
      const code = fs.readFileSync(path.join(dir, "index.js"), "utf8");
      new vm.Script(code, { filename: name + "/index.js" });
      assert(code.indexOf("var source=") === 0 || code.indexOf("var source =") === 0, "bundle must define the source global");
      return code.length;
    });
    check("Repo: " + name + " info.json matches versioning entry", () => {
      const info = JSON.parse(fs.readFileSync(path.join(dir, "info.json"), "utf8"));
      const entry = versioning.sources.find((source) => source.id === name);
      assert(entry, "versioning entry missing");
      assertEqual(info.id, name, "info id");
      assertEqual(info.name, entry.name, "info name");
      assertEqual(info.version, entry.version, "info version");
      assertEqual(info.contentRating, entry.contentRating, "info contentRating");
      const required = CLOUDFLARE_SOURCES.has(name) ? [1, 4, 16, 64] : [1, 4, 64];
      for (const capability of required) {
        assert(entry.capabilities.indexOf(capability) !== -1, "capabilities missing " + capability + ": " + JSON.stringify(entry.capabilities));
      }
      return info;
    });
  }

  check("Repo: Mangahub placeholder cover bundled", () => {
    const placeholder = path.join(bundlesDir, "Mangahub", "static", "placeholder.png");
    assert(fs.existsSync(placeholder), "missing bundles/Mangahub/static/placeholder.png");
    const bytes = fs.readFileSync(placeholder);
    const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    assert(bytes.subarray(0, 8).equals(pngMagic), "placeholder is not a PNG");
    assertEqual(bytes.readUInt32BE(16), 360, "placeholder width");
    assertEqual(bytes.readUInt32BE(20), 540, "placeholder height");
    return bytes.length;
  });

  check("Repo: authors recorded as Rakha28", () => {
    for (const source of versioning.sources) {
      const developer = source.developers && source.developers[0];
      assert(developer && developer.name === "Rakha28", source.id + " developer is " + JSON.stringify(developer));
    }
    return true;
  });

  if (!finalMode) return;

  for (const name of EXTENSIONS) {
    const dir = path.join(root, name);
    check("Final: root " + name + " folder holds the 0.9 bundle", () => {
      for (const file of ["index.js", "info.json", "static/icon.png"]) {
        assert(fs.existsSync(path.join(dir, file)), "missing " + name + "/" + file);
      }
      new vm.Script(fs.readFileSync(path.join(dir, "index.js"), "utf8"), { filename: name + "/index.js" });
      const info = JSON.parse(fs.readFileSync(path.join(dir, "info.json"), "utf8"));
      assertEqual(info.id, name, "info id");
      return true;
    });
    check("Final: root " + name + " 0.8 bundle backed up", () => {
      assert(fs.existsSync(path.join(dir, "source.0.8.js")), "missing source.0.8.js backup");
      const backup = fs.readFileSync(path.join(dir, "source.0.8.js"), "utf8");
      assert(backup.indexOf("this.Sources = _Sources") !== -1, "backup is not the original 0.8 bundle");
      assert(!fs.existsSync(path.join(dir, "source.js")), "legacy source.js should be removed");
      return true;
    });
  }

  for (const name of EXTENSIONS) {
    check("Final: root " + name + "/static matches the bundle", () => {
      const collect = (dir) => {
        const files = {};
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            for (const [child, hash] of Object.entries(collect(full))) files[entry.name + "/" + child] = hash;
          } else {
            files[entry.name] = fs.readFileSync(full).toString("base64").length + ":" + fs.readFileSync(full).subarray(0, 16).toString("hex");
          }
        }
        return files;
      };
      const bundleStatic = collect(path.join(bundlesDir, name, "static"));
      const rootStatic = collect(path.join(root, name, "static"));
      assertEqual(JSON.stringify(rootStatic), JSON.stringify(bundleStatic), "static files differ between bundles/" + name + " and " + name);
      return Object.keys(rootStatic);
    });
  }

  check("Final: Mangahub placeholder served from root folder", () => {
    const placeholder = path.join(root, "Mangahub", "static", "placeholder.png");
    assert(fs.existsSync(placeholder), "missing Mangahub/static/placeholder.png");
    return fs.statSync(placeholder).size;
  });

  check("Final: built bundle sizes are plausible", () => {
    const sizes = {};
    for (const name of EXTENSIONS) {
      sizes[name] = fs.statSync(path.join(root, name, "index.js")).size;
      assert(sizes[name] > 20000, name + " bundle looks too small: " + sizes[name]);
    }
    return sizes;
  });
}
