/**
 * lib/attachments.mjs — per-prompt composer file attachments.
 *
 * Composer attachments are short-lived: they live inside a single
 * submission and are visible in the chat thread as an attached file
 * on the user's turn. They are NOT durable project sources (those
 * live in the Sources tab — see lib/sources.mjs).
 *
 * Typical flow for an external_agent-style submission:
 *
 *   clearComposerAttachments(page);          // drop any draft attachments
 *   await attachFile(page, requestFile);     // primary packet
 *   for (const path of supportingFiles) {
 *     await attachFile(page, path);          // optional extras
 *   }
 *   // then fillComposer, assertAttachmentsReady, clickSend, and
 *   // missingSentAttachments once the message is sent
 *
 * ## Public API
 *
 *   attachFile(page, filePath) -> void
 *       Set the file on the composer's file input (menu → file chooser as a
 *       fallback) and wait until its upload has finished and its tile stayed;
 *       retries a file whose tile vanished. Throws if it never sticks.
 *
 *   clearComposerAttachments(page) -> void
 *       Click every "Remove file N: <name>" button in the composer to drop
 *       all draft attachments. Safe to call on an empty composer (no-op).
 *
 *   assertAttachmentBudget(filePaths) -> void
 *       Throw if one message would carry more files than the model reads.
 *
 *   assertAttachmentsReady(page, filePaths) -> void
 *       Right before Send: every file's tile is in the composer with its upload
 *       finished (re-attaching any that vanished), and no other tile is there.
 *
 *   missingSentAttachments(page, filePaths) -> string[]
 *       Right after Send: the names that the sent message does not carry.
 *
 * ## Uploads can fail after the tile appears
 *
 * A file's tile appears in the composer at once, with a progress ring, while it
 * uploads and is processed. On 2026-09-22 processing failed intermittently: ChatGPT
 * showed an "Unknown error occurred" toast and removed the tile a few seconds later,
 * and a plain-reader gate went out without the paper it was to be read against.
 * attachFile therefore waits until the upload has finished and the tile has stayed,
 * and retries a file whose tile vanished. Tile markup (both handled below):
 *
 *   - 2026-09-28: a `span.group/composer-attachment` holding
 *     `button.composer-attachment-surface[aria-label="<name>"]` and a remove
 *     button labelled "Remove <name>". The tile appears only once the upload has
 *     finished (about 2 s for a 30 KB file, 4 s for a 600 KB PDF), with no
 *     progress ring, so a present tile counts as ready.
 *   - 2026-09-22: `form [role="group"][aria-label="<name>"]`, a progress ring
 *     while uploading, and a remove button "Remove file N: <name>".
 *
 * Remove buttons sit under the tile's own click target, so they are clicked
 * through the DOM.
 *
 * ## Renamed uploads
 *
 * Since 2026-10-12 ChatGPT renames an upload whose name already exists in the
 * account's file library: `paper.tex` comes back as `paper(1).tex` or
 * `paper(20261013-014420).tex`, on the composer tile and on the sent message.
 * Every name check below therefore accepts one bracketed suffix before the
 * extension (uploadedNameMatches).
 *
 * ## Four files per message
 *
 * On 2026-09-21 a GPT-6 Pro chat was sent seven files (the request plus six
 * inputs). Every chip rendered and the send went through, but the model could
 * open only the first four in attachment order — the request and three inputs —
 * and reported the other three missing, whatever their size. Nothing in the UI
 * shows the drop, so the budget is enforced before anything is attached: split
 * a larger input set across a follow-up message in the same chat.
 * MPP_MAX_ATTACHMENTS overrides the limit if ChatGPT raises it.
 */

import path from 'node:path';

export const MAX_ATTACHMENTS_PER_MESSAGE =
  Number.parseInt(process.env.MPP_MAX_ATTACHMENTS || '', 10) || 4;

export function assertAttachmentBudget(filePaths) {
  if (filePaths.length <= MAX_ATTACHMENTS_PER_MESSAGE) return;
  const names = filePaths.map((item) => path.basename(item));
  throw new Error(
    `This message would carry ${filePaths.length} files (${names.join(', ')}), but the model `
    + `opens only the first ${MAX_ATTACHMENTS_PER_MESSAGE} and silently drops the rest. `
    + `Attach at most ${MAX_ATTACHMENTS_PER_MESSAGE - 1} inputs besides the request, and send `
    + `the others in a follow-up message to the same chat.`,
  );
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Regex source for the labels ChatGPT may give an upload of `baseName` (see "Renamed uploads"). */
function uploadNamePattern(baseName) {
  const ext = path.extname(baseName);
  const stem = baseName.slice(0, baseName.length - ext.length);
  const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return `^${escape(stem)}(?:\\([^()]*\\))?${escape(ext)}$`;
}

/** Whether a tile or sent-file label is the upload of `baseName`, possibly renamed. */
export function uploadedNameMatches(label, baseName) {
  return new RegExp(uploadNamePattern(baseName)).test(label || '');
}

// Remove buttons of composer attachment tiles, in either markup (see the header).
const REMOVE_BUTTON_SELECTOR = [
  'form button[aria-label^="Remove file"]',
  'form [class*="group/composer-attachment"] button[aria-label^="Remove "]',
].join(', ');

/** The composer tile of one file: 'absent', 'uploading' (progress ring shown) or 'ready'. */
async function tileState(page, baseName) {
  return page.evaluate((pattern) => {
    const matches = (element) => new RegExp(pattern).test(element.getAttribute('aria-label') || '');
    const surface = [...document.querySelectorAll('form button.composer-attachment-surface[aria-label]')].find(matches);
    const tile = surface
      ? (surface.closest('[class*="group/composer-attachment"]') || surface.parentElement)
      : [...document.querySelectorAll('form [role="group"][aria-label]')].find(matches);
    if (!tile) return 'absent';
    const ring = [...tile.querySelectorAll('svg circle[stroke-dasharray], [role="progressbar"], [aria-busy="true"]')]
      .some((el) => el.getClientRects().length > 0);
    return ring ? 'uploading' : 'ready';
  }, uploadNamePattern(baseName));
}

/** Names on the composer's attachment tiles. */
async function composerTileNames(page) {
  return page.evaluate(() => {
    const current = [...document.querySelectorAll('form button.composer-attachment-surface[aria-label]')]
      .map((surface) => surface.getAttribute('aria-label'));
    const legacy = [...document.querySelectorAll('form [role="group"][aria-label]')]
      .filter((tile) => tile.querySelector('button[aria-label^="Remove file"]'))
      .map((tile) => tile.getAttribute('aria-label'));
    return [...new Set([...current, ...legacy])];
  });
}

/**
 * Wait for one file's upload to settle. Returns 'ready' once the tile has shown no
 * progress ring for two consecutive polls, 'failed' if a tile that appeared was
 * removed, and 'never' if no tile appeared within appearMs.
 */
async function waitForUpload(page, baseName, { appearMs = 20000, settleMs = 180000 } = {}) {
  const started = Date.now();
  let seen = false;
  let readyPolls = 0;
  while (Date.now() - started < settleMs) {
    const state = await tileState(page, baseName);
    if (state === 'absent') {
      if (seen) return 'failed';
      if (Date.now() - started > appearMs) return 'never';
      readyPolls = 0;
    } else {
      seen = true;
      readyPolls = state === 'ready' ? readyPolls + 1 : 0;
      if (readyPolls >= 2) return 'ready';
    }
    await sleep(750);
  }
  return seen ? 'uploading' : 'never';
}

async function setComposerFile(page, resolved) {
  const inForm = page.locator('form input[type="file"]');
  const nonImage = page.locator('input[type="file"]:not([accept="image/*"])');
  const input = (await inForm.count()) > 0 ? inForm.first()
    : (await nonImage.count()) > 0 ? nonImage.first() : page.locator('input[type="file"]').first();
  if ((await input.count()) === 0) return false;
  await input.setInputFiles(resolved).catch(() => {});
  return true;
}

export async function attachFile(page, filePath) {
  const resolved = path.resolve(filePath);
  const baseName = path.basename(resolved);
  const outcomes = [];

  // 1) The hidden file input in the composer form. Driving it with setInputFiles is
  //    far more robust than the menu→filechooser event, which broke whenever
  //    ChatGPT renamed the button/menuitem. A freshly loaded page can ignore the
  //    first setInputFiles (no tile appears), and an upload can fail after its tile
  //    appears (see the header); both are retried. No tile means nothing was
  //    uploaded, so a retry cannot attach the file twice.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (!(await setComposerFile(page, resolved))) {
      outcomes.push('no file input');
      await sleep(2000);
      continue;
    }
    const outcome = await waitForUpload(page, baseName);
    if (outcome === 'ready') return;
    outcomes.push(outcome);
    if (outcome === 'uploading') break;
    if (outcome === 'failed') {
      console.error(`WARNING: ChatGPT removed ${baseName} after uploading it; retrying (${attempt + 1}/4).`);
      await sleep(5000 * (attempt + 1));
    }
  }

  // 2) Fallback: explicit menu → filechooser (older/explicit UI), bounded so a
  //    broken menu fails fast instead of hanging the full default timeout.
  if (!outcomes.includes('uploading')) {
    try {
      const addButton = page.getByRole('button', { name: 'Add files and more', exact: true }).first();
      await addButton.click();
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser', { timeout: 10000 }),
        page.getByRole('menuitem', { name: /Add photos & files/i }).click(),
      ]);
      await chooser.setFiles(resolved);
      const outcome = await waitForUpload(page, baseName);
      if (outcome === 'ready') return;
      outcomes.push(`menu: ${outcome}`);
    } catch (error) {
      outcomes.push(`menu: ${String(error.message).split('\n')[0]}`);
    }
  }
  throw new Error(`Could not attach ${baseName} to the composer (${outcomes.join('; ')}).`);
}

/**
 * Last check before Send: every file's upload has finished and its tile is still
 * there, re-attaching any whose tile vanished, and the composer holds no other file.
 */
export async function assertAttachmentsReady(page, filePaths) {
  const expected = filePaths.map((item) => path.basename(path.resolve(item)));
  for (let index = 0; index < filePaths.length; index += 1) {
    const outcome = await waitForUpload(page, expected[index], { appearMs: 2000 });
    if (outcome === 'ready') continue;
    console.error(`WARNING: ${expected[index]} is not in the composer before send (${outcome}); attaching it again.`);
    await attachFile(page, filePaths[index]);
  }
  const present = await composerTileNames(page);
  const missing = expected.filter((name) => !present.some((label) => uploadedNameMatches(label, name)));
  const extra = present.filter((label) => !expected.some((name) => uploadedNameMatches(label, name)));
  if (missing.length || extra.length) {
    throw new Error(`Composer attachments do not match the submission: missing ${missing.join(', ') || '(none)'}; `
      + `unexpected ${extra.join(', ') || '(none)'}. Refusing to send.`);
  }
}

/** After Send: the expected file names that the last user message does not carry. */
export async function missingSentAttachments(page, filePaths, { timeoutMs = 20000, reloadOnce = true } = {}) {
  const expected = filePaths.map((item) => path.basename(path.resolve(item)));
  if (expected.length === 0) return [];
  const started = Date.now();
  let missing = expected;
  while (Date.now() - started < timeoutMs) {
    const names = await page.evaluate(() => {
      // 2026-09-28 UI: the last user unit; each sent file is a button labelled with its name.
      const userUnits = document.querySelectorAll('[data-chatgpt-search-unit-key$=":user"]');
      if (userUnits.length > 0) {
        const unit = userUnits[userUnits.length - 1];
        return [...unit.querySelectorAll('[aria-label], [title]')]
          .flatMap((element) => [element.getAttribute('aria-label'), element.getAttribute('title')])
          .filter(Boolean);
      }
      const turns = document.querySelectorAll('[data-message-author-role="user"]');
      const last = turns[turns.length - 1];
      const turn = last ? (last.closest('article') || last.closest('[data-testid^="conversation-turn"]') || last) : null;
      if (!turn) return [];
      return [...turn.querySelectorAll('[role="group"][aria-label], [aria-label]')]
        .map((element) => element.getAttribute('aria-label'))
        .concat([...turn.querySelectorAll('div.truncate')].map((element) => element.textContent.trim()));
    }).catch(() => []);
    missing = expected.filter((name) => !names.some((label) => uploadedNameMatches(label, name)));
    if (missing.length === 0) return [];
    await sleep(1000);
  }
  // A Deep Research send (2026-10-03) had not rendered the sent message 20 s
  // later, although both files were on it; one reload showed them. Reload once
  // before reporting files missing.
  if (reloadOnce && /\/c\/[0-9a-f-]{8,}/i.test(page.url())) {
    await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
    await sleep(5000);
    return missingSentAttachments(page, filePaths, { timeoutMs, reloadOnce: false });
  }
  return missing;
}

export async function clearComposerAttachments(page) {
  const removeButtons = page.locator(REMOVE_BUTTON_SELECTOR);
  for (let index = 0; index < 20 && (await removeButtons.count()) > 0; index += 1) {
    // The tile's own click target covers its remove button, so click through the DOM.
    await removeButtons.first().evaluate((button) => button.click());
    await page.waitForTimeout(300);
  }
}
