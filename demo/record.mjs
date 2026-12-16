/**
 * Record the demo to an mp4.
 *
 * It opens the demo page with ?play=1 and captures the real browser repaints
 * through the DevTools screencast, so the clip shows the running page - the
 * same page a person gets from `npm run demo` - not a re-render.
 *
 *   npm run demo            (in another terminal)
 *   npm run demo:record     -> demo/out/service-provider-assistant-demo.mp4
 */

import { mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const here = fileURLToPath(new URL('.', import.meta.url));
const outDir = join(here, 'out');
const framesDir = join(outDir, 'frames');
const base = process.env.DEMO_URL ?? 'http://127.0.0.1:8787';
const chrome = process.env.CHROME_PATH ?? '/usr/bin/google-chrome';
const output = process.env.OUTPUT ?? join(outDir, 'service-provider-assistant-demo.mp4');

const WIDTH = 1600;
const HEIGHT = 900;

await rm(framesDir, { recursive: true, force: true });
await mkdir(framesDir, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--hide-scrollbars', '--force-color-profile=srgb', `--window-size=${WIDTH},${HEIGHT}`],
  defaultViewport: { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1 },
});

const page = await browser.newPage();
const cdp = await page.createCDPSession();

const frames = [];
cdp.on('Page.screencastFrame', (event) => {
  frames.push({ data: event.data, at: event.metadata.timestamp });
  cdp.send('Page.screencastFrameAck', { sessionId: event.sessionId }).catch(() => {});
});

// DEMO_SPEED divides the script's own pauses, for a machine where the page's
// round trips take longer than they did when the clip was first cut. Left
// unset, the demo plays exactly as it does by hand.
const speed = process.env.DEMO_SPEED;
await page.goto(`${base}/?play=1${speed ? `&speed=${speed}` : ''}`, { waitUntil: 'domcontentloaded' });
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: WIDTH, maxHeight: HEIGHT, everyNthFrame: 1 });

console.log('recording…');
await page.waitForFunction('window.__demoDone === true', { timeout: 120000, polling: 200 });
await new Promise((resolve) => setTimeout(resolve, 900));

await cdp.send('Page.stopScreencast').catch(() => {});
await browser.close();

if (frames.length < 10) throw new Error(`only ${frames.length} frames captured`);

const start = frames[0].at;
const written = [];
for (const [index, frame] of frames.entries()) {
  const name = `f${String(index).padStart(5, '0')}.jpg`;
  await writeFile(join(framesDir, name), Buffer.from(frame.data, 'base64'));
  written.push({ name, at: frame.at - start });
}

// The screencast only emits a frame when the page repaints, so frame spacing is
// uneven. Rebuild it as a constant 30 fps sequence first: each output frame takes
// the last captured frame at or before its timestamp. Encoding that is exact, and
// the clip length matches the screen time instead of drifting on rounding.
const tail = 1.2;
const total = written[written.length - 1].at + tail;
const fps = 30;
const count = Math.round(total * fps);
const cfrDir = join(outDir, 'frames-cfr');
await rm(cfrDir, { recursive: true, force: true });
await mkdir(cfrDir, { recursive: true });

let cursor = 0;
for (let index = 0; index < count; index += 1) {
  const at = index / fps;
  while (cursor + 1 < written.length && written[cursor + 1].at <= at) cursor += 1;
  const name = `c${String(index).padStart(5, '0')}.jpg`;
  await symlink(join(framesDir, written[cursor].name), join(cfrDir, name));
}

console.log(`${written.length} captured frames -> ${count} frames at ${fps}fps, encoding…`);

// Two-step recording for a slow machine: capture the frames in one run, encode
// them in the next. Nothing about the output changes; it only moves the encode
// out of the capture run's wall clock.
if (process.env.RECORD_NO_ENCODE === '1') {
  await writeFile(join(outDir, 'encode.json'), JSON.stringify({ fps, cfrDir, output }));
  console.log('capture only: frames are ready, encode with RECORD_ENCODE_ONLY=1');
  process.exit(0);
}

await new Promise((resolve, reject) => {
  const ffmpeg = spawn('ffmpeg', [
    '-y',
    '-framerate', String(fps),
    '-i', join(cfrDir, 'c%05d.jpg'),
    '-c:v', 'libx264',
    '-preset', 'medium',
    '-crf', '20',
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    output,
  ]);
  ffmpeg.stderr.on('data', (chunk) => process.stderr.write(chunk));
  ffmpeg.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`))));
});

console.log(`wrote ${output}`);
