// Headless smoke test: opens the game, collects console errors, runs optional
// actions, saves a screenshot. Usage:
//   node scripts/verify.mjs [url] [actionsJsExpression] [outName] [--mobile]
import puppeteer from 'puppeteer-core';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2).filter(a => a !== '--mobile');
const mobile = process.argv.includes('--mobile');
const url = args[0] || 'http://localhost:5179/driftborn/';
const actions = args[1] && args[1] !== '-' ? args[1] : '';
const outName = args[2] || 'out.png';

const browserPath = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
].find(existsSync);

const browser = await puppeteer.launch({
  executablePath: browserPath,
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--no-sandbox', '--hide-scrollbars']
});

try {
  const page = await browser.newPage();
  if (mobile) {
    await page.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148');
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  } else {
    await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });
  }

  const errors = [];
  page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));
  page.on('console', m => {
    if (m.type() === 'error' || m.type() === 'warning') errors.push(m.type().toUpperCase() + ': ' + m.text());
  });

  await page.goto(url, { waitUntil: 'networkidle2', timeout: 40000 });
  await page.waitForFunction('window.__game && window.__game.ready', { timeout: 20000 })
    .catch(() => errors.push('TIMEOUT: __game.ready never became true'));

  let result = null;
  if (actions) {
    result = await page.evaluate(actions).catch(e => 'EVAL ERROR: ' + e.message);
    await new Promise(r => setTimeout(r, 900));
  }

  await new Promise(r => setTimeout(r, 600));
  const info = await page.evaluate('window.__game ? window.__game.info() : null').catch(() => null);
  await page.screenshot({ path: join(here, outName) });

  console.log(JSON.stringify({ browser: browserPath, errors, result, info }, null, 2));
} finally {
  await browser.close();
}
