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
 *   // then fillComposer + clickSend from lib/composer.mjs
 *
 * ## Public API
 *
 *   attachFile(page, filePath) -> void
 *       Click "Add files and more" → "Add photos & files" menuitem,
 *       set the chosen file via the file chooser, wait for the
 *       filename chip to appear in the composer (30s timeout).
 *
 *   clearComposerAttachments(page) -> void
 *       Click every "Remove file" button in the composer to drop all
 *       draft attachments. Safe to call on an empty composer (no-op).
 *
 *   assertAttachmentBudget(filePaths) -> void
 *       Throw if one message would carry more files than the model reads.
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

export async function attachFile(page, filePath) {
  const resolved = path.resolve(filePath);
  const baseName = path.basename(resolved);

  const chipVisible = async (timeout) => {
    try {
      await page.getByText(baseName, { exact: true }).first().waitFor({ state: 'visible', timeout });
      return true;
    } catch {
      return false;
    }
  };

  // 1) Hidden file-input fast path. The "Add photos & files" menuitem just forwards a
  //    click to a hidden <input type="file"> in the composer; driving that input
  //    directly with setInputFiles is far more robust than the menu→filechooser event,
  //    which breaks whenever ChatGPT renames the button/menuitem (it did — the menu
  //    click stopped emitting a filechooser, hanging the 30s wait). Mirror the
  //    hidden-input approach already proven in lib/sources.mjs.
  //    The input can exist before the composer listens to it: twice on 2026-09-21 a
  //    freshly loaded page ignored the first setInputFiles (no chip, nothing uploaded)
  //    and a plain rerun of the same submission worked. So re-find the input and try
  //    again before falling back. No chip means the change was not handled, so a
  //    retry cannot attach the file twice.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const nonImage = page.locator('input[type="file"]:not([accept="image/*"])');
    const fileInput = (await nonImage.count()) > 0 ? nonImage.first() : page.locator('input[type="file"]').first();
    if ((await fileInput.count()) === 0) {
      await page.waitForTimeout(2000);
      continue;
    }
    await fileInput.setInputFiles(resolved).catch(() => {});
    if (await chipVisible(attempt === 0 ? 15000 : 20000)) {
      await page.waitForTimeout(1000);
      return;
    }
    await page.waitForTimeout(3000);
  }

  // 2) Fallback: explicit menu → filechooser (older/explicit UI), bounded so a broken
  //    menu fails fast instead of hanging the full default timeout.
  const addButton = page.getByRole('button', { name: 'Add files and more', exact: true }).first();
  await addButton.click();
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 10000 }),
    page.getByRole('menuitem', { name: /Add photos & files/i }).click(),
  ]);
  await chooser.setFiles(resolved);

  await page.getByText(baseName, { exact: true }).first().waitFor({ state: 'visible', timeout: 30000 });
  await page.waitForTimeout(1000);
}

export async function clearComposerAttachments(page) {
  const removeButtons = page.getByRole('button', { name: 'Remove file', exact: true });
  const count = await removeButtons.count();
  for (let index = 0; index < count; index += 1) {
    await removeButtons.first().click();
    await page.waitForTimeout(200);
  }
}
