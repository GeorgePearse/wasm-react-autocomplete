import { rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const generatedGitignore = path.resolve(scriptDirectory, "../pkg/.gitignore");

// wasm-pack writes `pkg/.gitignore` containing `*`. npm honors nested
// .gitignore files while packing, so leaving it in place silently excludes the
// complete WASM runtime from the tarball.
await rm(generatedGitignore, { force: true });
