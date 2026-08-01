import { mkdtemp, mkdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright";
import { createServer as createViteServer } from "vite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const videoOutputPath = path.join(repoRoot, "docs", "media", "autocomplete-demo.webm");

async function pause(page, duration) {
  await page.waitForTimeout(duration);
}

async function recordDemo() {
  await mkdir(path.dirname(videoOutputPath), { recursive: true });

  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "wasm-react-autocomplete-demo-"));
  const viteServer = await createViteServer({
    appType: "mpa",
    clearScreen: false,
    logLevel: "error",
    root: repoRoot,
    server: {
      host: "127.0.0.1",
      port: 4173,
      strictPort: false,
    },
  });
  await viteServer.listen();
  const origin = viteServer.resolvedUrls?.local[0];

  if (!origin) {
    throw new Error("Failed to resolve the Vite dev server URL.");
  }

  const browser = await chromium.launch({
    headless: true,
  });

  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 960 },
      recordVideo: {
        dir: tempRoot,
        size: { width: 1440, height: 960 },
      },
    });
    const page = await context.newPage();
    const video = page.video();
    const browserErrors = [];

    page.on("console", (message) => {
      if (message.type() === "error") {
        browserErrors.push(`console.error: ${message.text()}`);
      }
    });
    page.on("pageerror", (error) => {
      browserErrors.push(`pageerror: ${error.message}`);
    });

    await page.goto(`${origin}demo/index.html`, {
      waitUntil: "networkidle",
    });
    await page.waitForFunction(() => {
      return document.body.dataset.ready === "true" || document.body.dataset.ready === "error";
    });

    const readyState = await page.evaluate(() => document.body.dataset.ready);
    if (readyState !== "true") {
      const statusMessage = (await page.getByTestId("status").textContent()) ?? "Unknown error";
      throw new Error([statusMessage, ...browserErrors].filter(Boolean).join("\n"));
    }

    await pause(page, 700);

    const composer = page.getByTestId("composer");
    await composer.click();
    await composer.type("thanks for the q", { delay: 110 });
    await pause(page, 1300);

    // Tab accepts the darker ghost word; the chain recomputes each time.
    for (const delay of [750, 750, 750]) {
      await composer.press("Tab");
      await pause(page, delay);
    }

    // Shift+Tab accepts the whole remaining chain in one go.
    await composer.press("Shift+Tab");
    await pause(page, 1700);

    await context.close();

    if (!video) {
      throw new Error("Playwright did not produce a video for the demo page.");
    }

    await video.saveAs(videoOutputPath);
  } finally {
    await browser.close();
    await viteServer.close();
    await rm(tempRoot, { recursive: true, force: true });
  }
}

void recordDemo().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
