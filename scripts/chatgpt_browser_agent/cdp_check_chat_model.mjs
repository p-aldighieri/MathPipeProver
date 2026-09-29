#!/usr/bin/env node
/**
 * Check which model was used in a specific (already-sent) chat.
 * Looks at chat page metadata + screenshot.
 *
 * Usage: node cdp_check_chat_model.mjs <chatUrl> [port]
 *   port defaults to 9222.
 */
import os from 'node:os';
import path from 'node:path';
import { attachCDP } from './lib/browser.mjs';
import { PILL_SELECTOR } from './lib/model_pill.mjs';
const [,, chatUrl, portArg] = process.argv;
const port = parseInt(portArg || '9222', 10);
const { context, close } = await attachCDP({ port });
let page = context.pages().find(p => p.url().includes('chatgpt.com')) || context.pages()[0];
await page.bringToFront();
await page.goto(chatUrl, { waitUntil: 'domcontentloaded' });
try {
  await page.waitForSelector('[data-message-author-role="assistant"], [data-chatgpt-search-unit-key$=":assistant"]', { timeout: 15000 });
} catch {}
await page.waitForTimeout(2000);
const state = await page.evaluate((pillSelector) => {
  const out = { modelHints: [], thoughtCount: 0, assistantCount: 0 };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n;
  while (n = walker.nextNode()) {
    const t = (n.nodeValue || '').trim();
    if (/thought for .+/i.test(t) || /reasoned .+/i.test(t) || /thinking\.{0,3}$/i.test(t)) {
      out.thoughtCount += 1;
      out.modelHints.push(t.slice(0, 200));
    }
    if (/GPT[- ]?\d+(\.\d+)?/i.test(t) || /pro thinking/i.test(t) || /worked for/i.test(t)) {
      out.modelHints.push(t.slice(0, 200));
    }
  }
  out.assistantCount = document.querySelectorAll('[data-message-author-role="assistant"], [data-chatgpt-search-unit-key$=":assistant"]').length;
  const pillBtn = document.querySelector(pillSelector);
  out.composerPill = pillBtn ? (pillBtn.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean).join(' ') : null;
  return out;
}, PILL_SELECTOR);
console.log(JSON.stringify(state, null, 2));
const shot = path.join(os.tmpdir(), 'chat_model_check.png');
await page.screenshot({ path: shot, fullPage: false });
console.log(`Screenshot: ${shot}`);
await close();
