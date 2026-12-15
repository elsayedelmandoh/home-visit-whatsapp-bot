/**
 * Take the README screenshots from the running demo.
 *
 * Each scene replays a slice of the real conversation against the real handler
 * with the animation turned off, so a still shows a state the bot actually
 * produced, not a mock-up.
 *
 *   npm run demo            (in another terminal)
 *   npm run demo:shots      -> docs/images/*.png
 */

import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const here = fileURLToPath(new URL('.', import.meta.url));
const outDir = join(here, '..', 'docs', 'images');
const base = process.env.DEMO_URL ?? 'http://127.0.0.1:8787';
const chrome = process.env.CHROME_PATH ?? '/usr/bin/google-chrome';

const SCENES = ['booking', 'price', 'outside', 'emergency', 'provider', 'voice', 'calendar'];

await mkdir(outDir, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--hide-scrollbars', '--force-color-profile=srgb', '--window-size=1600,900'],
  defaultViewport: { width: 1600, height: 900, deviceScaleFactor: 1 },
});

const page = await browser.newPage();

for (const scene of SCENES) {
  await page.goto(`${base}/?scene=${scene}&speed=999`, { waitUntil: 'networkidle0' });
  await page.waitForFunction('window.__demoDone === true', { timeout: 60000 });
  await new Promise((resolve) => setTimeout(resolve, 500));
  const file = join(outDir, `demo-${scene}.png`);
  await page.screenshot({ path: file, type: 'png' });
  console.log(`saved ${file}`);
}

await browser.close();
