#!/usr/bin/env node
/**
 * cg_create_project.mjs — create a ChatGPT project with PROJECT-ONLY memory.
 *
 * Usage: node cg_create_project.mjs --port 9228 --name "Project Name" [--shot path.png] [--dry-run]
 *
 * Flow (verified 2026-10-12 UI): open a fresh tab on /projects -> "Create" (text
 * button, top right) -> fill input[name="project-name"] in the "Create project"
 * dialog -> open the "Default memory" menu button in the dialog footer -> pick the
 * "Project-only memory" radio -> VERIFY: re-opened, that radio is aria-checked, and
 * the menu button reads "Project-only memory" (memory is IMMUTABLE after creation,
 * so abort if not confirmed) -> "Create project".
 * --dry-run runs every step except the final Create click. The tab is closed on exit.
 * Prints "PROJECT_URL: <url>" on success.
 * Exit codes: 0 ok; 1 error; 2 radio not found; 3 Project-only not confirmed;
 * 4 menu would not close; 5 dialog would not open; 6/7 menu would not open; 8 no
 * enabled "Create project" button.
 */
import { attachCDP } from './lib/browser.mjs';

const args = process.argv.slice(2);
let port = 9228, name = '', shot = '', dryRun = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--port') port = parseInt(args[++i], 10);
  else if (args[i] === '--name') name = args[++i];
  else if (args[i] === '--shot') shot = args[++i];
  else if (args[i] === '--dry-run') dryRun = true;
}
if (!name) { console.error('ERROR: --name required'); process.exit(1); }
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
class Abort extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const abort = (code, msg) => { throw new Abort(code, msg); };

const { context, close } = await attachCDP({ port });
const page = await context.newPage();
try {
  await page.bringToFront();
  await page.goto('https://chatgpt.com/projects', { waitUntil: 'domcontentloaded' });

  const entry = page.getByRole('button', { name: 'Create', exact: true }).first();
  const dialog = page.locator('[role="dialog"]').filter({ has: page.locator('input[name="project-name"]') });
  const nameInput = dialog.locator('input[name="project-name"]');
  await entry.waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
  for (let i = 0; i < 3 && !(await nameInput.isVisible()); i++) {
    await entry.click({ timeout: 5000 }).catch(() => {});
    await nameInput.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
  }
  if (!(await nameInput.isVisible())) abort(5, 'could not open the Create project dialog.');
  await nameInput.fill(name);

  // Memory is a Radix menu: the trigger's aria-expanded tracks it, and clicking a
  // radio item selects it and closes the menu. Never press Escape here: if the menu
  // has already closed, Escape dismisses the whole dialog.
  const memButton = dialog.locator('button[aria-haspopup="menu"]').filter({ hasText: /memory/i }).first();
  const projectOnly = page.locator('[role="menu"] [role="menuitemradio"]').filter({ hasText: /project-only/i }).first();
  const isOpen = async () => (await memButton.getAttribute('aria-expanded').catch(() => null)) === 'true';
  const openMenu = async () => {
    for (let i = 0; i < 3 && !(await isOpen()); i++) {
      await memButton.click({ timeout: 5000 }).catch(() => {});
      for (let t = 0; t < 10 && !(await isOpen()); t++) await sleep(300);
    }
    return isOpen();
  };
  const pickProjectOnly = async () => {
    await projectOnly.click({ timeout: 5000 });
    for (let t = 0; t < 10 && (await isOpen()); t++) await sleep(300);
    return !(await isOpen());
  };

  if (!(await openMenu())) abort(6, 'could not open the memory menu.');
  if (!(await projectOnly.count())) abort(2, '"Project-only memory" radio not found. Not creating.');
  if (!(await pickProjectOnly())) abort(4, 'memory menu did not close after picking Project-only.');

  // Re-open to read the radio state, then close it by re-picking the same item.
  if (!(await openMenu())) abort(7, 'could not reopen the memory menu to verify.');
  const checked = await projectOnly.getAttribute('aria-checked');
  if (shot) await page.screenshot({ path: shot });
  if (!(await pickProjectOnly())) abort(4, 'memory menu did not close before Create.');
  const label = ((await memButton.innerText()) || '').trim();
  console.log('Memory state:', JSON.stringify({ projectOnlyChecked: checked, button: label }));
  if (checked !== 'true' || !/^project-only memory$/i.test(label)) {
    abort(3, `Project-only memory NOT confirmed (checked=${checked}, button="${label}"). Not creating (setting is immutable).`);
  }

  const createBtn = dialog.getByRole('button', { name: 'Create project', exact: true });
  for (let t = 0; t < 20 && !(await createBtn.isEnabled().catch(() => false)); t++) await sleep(400);
  if (!(await createBtn.isEnabled().catch(() => false))) abort(8, '"Create project" button not found/enabled.');
  if (dryRun) {
    console.log('DRY RUN: all checks passed; stopping before "Create project". Nothing was created.');
  } else {
    await createBtn.click({ timeout: 5000 });
    await page.waitForURL(/\/g\/g-p-[^/]+\/project/, { timeout: 20000 }).catch(() => {});
    const url = page.url();
    console.log('PROJECT_URL:', url);
    if (!/\/g\/g-p-[^/]+\/project/.test(url)) console.error('WARN: URL does not look like a project URL — verify manually.');
  }
} catch (e) {
  console.error(e instanceof Abort ? `ABORT: ${e.message}` : e);
  process.exitCode = e instanceof Abort ? e.code : 1;
} finally {
  await page.close().catch(() => {});
  await close();
}
