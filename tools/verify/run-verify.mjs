import path from "node:path";
import { summary } from "./runtime.mjs";
import { verifyMangahub } from "./mangahub-tests.mjs";
import { verifyMcReader } from "./mcreader-tests.mjs";
import { verifyManhwaToon } from "./manhwatoon-tests.mjs";
import { verifyManhwaClub } from "./manhwaclub-tests.mjs";
import { verifyToonTop } from "./toontop-tests.mjs";
import { verifyNovelBuddy } from "./novelbuddy-tests.mjs";
import { verifyHiperDex, verifyMadaraDex, verifyWebtoonXYZ } from "./ports-tests.mjs";
import { verifyRuntimeCompatibility } from "./runtime-compat-tests.mjs";
import { verifyRepo } from "./repo-tests.mjs";

const root = process.cwd();
const finalMode = process.argv.indexOf("--final") !== -1;

console.log("=== Mangahub (bundles/Mangahub/index.js) ===");
await verifyMangahub(path.join(root, "bundles", "Mangahub", "index.js"));

console.log("\n=== McReader (bundles/McReader/index.js) ===");
await verifyMcReader(path.join(root, "bundles", "McReader", "index.js"));

console.log("\n=== HiperDex (bundles/HiperDex/index.js) ===");
await verifyHiperDex(path.join(root, "bundles", "HiperDex", "index.js"));

console.log("\n=== MadaraDex (bundles/MadaraDex/index.js) ===");
await verifyMadaraDex(path.join(root, "bundles", "MadaraDex", "index.js"));

console.log("\n=== ManhwaToon (bundles/ManhwaToon/index.js) ===");
await verifyManhwaToon(path.join(root, "bundles", "ManhwaToon", "index.js"));

console.log("\n=== ManhwaClub (bundles/ManhwaClub/index.js) ===");
await verifyManhwaClub(path.join(root, "bundles", "ManhwaClub", "index.js"));

console.log("\n=== ToonTop (bundles/ToonTop/index.js) ===");
await verifyToonTop(path.join(root, "bundles", "ToonTop", "index.js"));

console.log("\n=== WebtoonXYZ (bundles/WebtoonXYZ/index.js) ===");
await verifyWebtoonXYZ(path.join(root, "bundles", "WebtoonXYZ", "index.js"));

console.log("\n=== NovelBuddy (bundles/NovelBuddy/index.js) ===");
await verifyNovelBuddy(path.join(root, "bundles", "NovelBuddy", "index.js"));

console.log("\n=== Runtime compatibility (app JS globals) ===");
verifyRuntimeCompatibility(root);

console.log("\n=== Repository checks ===");
verifyRepo(root, finalMode);

const ok = summary("TOTAL");
process.exit(ok ? 0 : 1);
