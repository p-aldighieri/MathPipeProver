# MathPipeProver

MathPipeProver's primary operating model is **smart scaffolding**: a Claude Code or Codex orchestrator stays mathematically engaged, curates the browser context, and decides what happens next. The repository supports two operating modes — smart scaffolding and the API pipeline — and the smart-scaffolding mode is the headline.

### Smart scaffolding (default)

A long-running Claude Code or Codex session acts as the proof operator. It reads proof state, synthesizes reviewer verdicts, narrows scope, refreshes durable sources, repairs browser state, and submits focused roles to ChatGPT Extended Pro through the browser tooling. Pair it with browser-backed configs, `prompts/soft/`, and orchestrator-reviewed stops (`orchestrator_controls_stop = true`) whenever you want the orchestrator to stay in charge.

### API pipeline (hands-off)

Fully automated, no browser, no human-visible orchestrator in the loop. All roles (formalizer, searcher, prover, reviewer, consolidator) run via API providers (OpenAI, Anthropic, Gemini). The pipeline uses built-in phase transitions and reviewer control hints instead of a separate router role. Use configs like `config/production.toml` or `config/default.toml`. Prompts come from `prompts/api/` (structured for API consumption). Run with `mpp run` / `mpp resume`.

In smart-scaffolding mode the orchestrator is expected to act intelligently, not mechanically: synthesize proof-state, reviewer verdicts, route obstructions, and current branch value before choosing the next role; do not merely relay model outputs or follow stale pipeline momentum when the mathematical frontier has already shifted. The API pipeline runs autonomously and uses the built-in phase transitions instead.

## Orchestrator Discipline

These apply in smart-scaffolding mode. They are the difference between a smart orchestrator and a relay.

- **Inspect base files before acting.** Before executing any user task brief, read the target source file (manuscript, conjecture statement, draft .tex / .pdf) end to end and extract every embedded comment, RED note, TODO, FIXME, "tasks for AI" block, and in-prose question. Treat each as a task item even when it does not appear in the user's brief — these author requests are easy to miss because they live in the source, not the prompt.
- **Run the gatekeeper before declaring done.** Every consolidator PASS is followed automatically by a gatekeeper pass. The gatekeeper checks scope (not logic): did the proof answer the original question, or was the question quietly narrowed? On `OBJECTIVE_NARROWED` or `OBJECTIVE_MISSED`, the gatekeeper proposes route-level re-attacks. Read its verdict before committing to "done" — it is the structural counterweight to local-minima tunnel vision inside the prover-reviewer loop.
- **Falling short is not done — re-attack by default.** An *attempt* is one full push of the pipeline (`searcher → breakdown → prover → reviewer → consolidator → gatekeeper`, including its fan-out of route-branches). When an attempt ends short of the original objective — gatekeeper `OBJECTIVE_NARROWED`/`OBJECTIVE_MISSED`, or every route stalled, hit budget, or reached diminishing returns — the default is **not** to stop. First **document the attempt**: commit the proof repo and write (or append to) an **attempt dossier** (routes tried, what closed vs. stalled, the central obstruction each hit, refuted routes, and the gatekeeper's re-attack strategies). Then **loop back to the searcher**, passing the dossier as an explicit input, to open a fresh attempt. Stopping is the exception and needs a recorded reason: the objective is met, it is disproved, genuinely distinct strategies are exhausted, or a human calls it. "We tried hard" and "diminishing returns" are re-attack *triggers*, not stop reasons. On re-attack, keep the objective, paper, and durable proof-state **untouched** (the objective is the fixed target); only add/refresh the dossier and swap out the spent route memo. If the gatekeeper flags the *formalization itself* (typical of `OBJECTIVE_MISSED`), it is legitimate to loop all the way back to the formalizer — re-reading the source statement with the dossier in hand — not just to the searcher. See `docs/soft_scaffolding.md` §Attempts and the Default Re-Attack Loop.
- **Simplify only after the objective is met (optional).** Once a result is locked (gatekeeper `OBJECTIVE_MET`, consolidated and reviewed), an optional post-gatekeeper simplification pipeline can look for a cleaner proof of the *same* theorem — "as simple as possible, but not simpler". It mirrors the main pipeline (`simplify-breakdown → per-block {simplify-search → simplifier → reviewer → simplify-compare} → consolidator → gatekeeper`) with `prove` swapped for `simplify, theorem preserved`: it reuses `06_reviewer`/`07_consolidator`/`08_gatekeeper` and adds templates `prompts/soft/09_simplify_breakdown`, `0a_simplify_search`, `0b_simplifier`, `0c_simplify_compare`. The breakdown emits a dependency DAG so independent blocks (and routes within a block) simplify in parallel; a block's simpler proof is adopted only if it is correct AND strictly-simpler-at-same-strength with its interface preserved. Never simplify a moving target, and never trade strength for brevity. See `docs/soft_scaffolding.md` §Optional Post-Gatekeeper Simplification Pipeline.
- **Ask for parseable output.** Submit role prompts that ask GPT Extended Pro for results in clearly-delimited blocks (the templates in `prompts/soft/` already do this). Without delimited output, dumps are slow and error-prone to parse. If you find yourself improvising a parse, the prompt template is what needs fixing.
- **Commit at meaningful checkpoints.** Commit in the proof repo (not MathPipeProver) at the end of each verified unit, scope shift, or major artifact production. The proof repo is the durable record of mathematical progress; MathPipeProver is the toolchain. Do not let unstaged proof work accumulate across multiple verified results.
- **Parallelize carefully — sequence by default.** ChatGPT throttles bursts ("You're making requests too quickly", 2026-09-21, after eight submissions with multi-file attachments in ~15 minutes while five watchers reloaded chat pages). Default to **one chat in flight and one watcher at a time**; the submit scripts also enforce a minimum gap between submissions (`MPP_MIN_SUBMIT_GAP_SECONDS`, default 180, see `lib/throttle.mjs`). Run two chats in parallel only when they are genuinely independent and the user has not asked for sequential work. Attach only the files a role needs. Keep an explicit log of which run owns which durable project source vs. which prompt-specific attachment, so concurrent runs do not collide on shared sources. When in doubt, sequence.
- **Keep subagents out of analytical proof work.** In the main natural-language proof pipeline, formalizer/searcher/breakdown/prover/reviewer/consolidator/gatekeeper roles go through ChatGPT Extended Pro via the browser-backed `external_agent` workflow. Subagents are only for a specifically requested coding/simulation task, or for Lean formalization work where the task is Lean/Mathlib/AXLE code checking or proof engineering.
- **A second model may check a finished proof, never write one.** After a consolidated result, an adversarial correctness read by a different model is a cheap way to catch what the reviewer role shares blind spots with. Run it read-only, on the consolidated report plus the formal target, asking for correctness only (measurability and measurable selection, versions of conditional distributions, exchanges of sup/inf/lim, the exact hypotheses of cited theorems, attainment versus approximation, null sets) and not writing. `.claude/agents/adversarial-math-referee.md` is that reader as a subagent; the same prompt runs headlessly with `claude -p --model <model> --effort xhigh`. Anything it flags is a candidate defect to verify, not a verdict: check it yourself or send it back through the reviewer role before changing the proof.
- **Vocabulary anchoring — requests seed responses.** Role outputs inherit the prompt's vocabulary (in the transparency-otc run, "load-bearing" from the first request came back as a response section title and stayed for 79 rounds), and any model coinage that a later request repeats becomes locked-in run dialect that the paper's authors cannot read. Write every role request in the source paper's own vocabulary — or, for from-scratch proofs with no source paper, in standard field terminology, preferring plain descriptive expressions over coined names. When a response declares a `## New Terms` block (see `prompts/fragments/vocabulary_anchoring.md`, included in all role templates), either adopt each term into `{PROOF_REPO}/glossary.md` — a durable source listing `term — one-line definition in the source's primitives` — or rename it to the source's phrasing in your next request before it spreads. Treat an undeclared coinage in a response as a defect to flag at review. Never use workflow bookkeeping words (ledger, quarantine, banked, kill-test, role names) inside the mathematical content of a request.
- **Author-facing deliverables are a separate register — always translate, never self-draft.** Anything the paper's authors will read (notes, errata, replacement sections) must be produced by the paper-writer role with `prompts/fragments/author_facing_hygiene.md` in force — not drafted directly by the orchestrator from pipeline artifacts, even under time pressure. (Skipping the writer role is exactly what made the 2026-07 transparency-otc rerun notes unreadable: 166 `pipeline/*.md` citations and undefined run jargon reached the author, where the earlier writer-role notes had zero.) Author-facing documents cite only the paper and the published literature; the provenance map (claim → pipeline file) lives in a separate internal appendix that does not ship. They also carry no **ghost prose** — residue of replaced content, such as caveats or contrasts that only make sense against text that no longer exists (see `author_facing_hygiene.md`): outward documents deliver the polished result, never a chronicle of the process. Before release, run the plain-reader gate (`prompts/soft/93_plain_reader_gate_soft.md`) in a fresh chat with only the paper + the deliverable attached; release requires `RELEASE_CLEAN`.

## Slash Commands

Available via `.claude/commands/`:

| Command | Description |
|---------|-------------|
| `/set-model-extended` | Set/verify ChatGPT's **Extended Pro target**. MUST run before any submission. |
| `/submit-role` | Submit a proof role prompt to a ChatGPT project. Verifies Extended Pro, sends, reports chat URL. |
| `/set-sources` | Add/remove durable files in a ChatGPT project's Sources tab. |
| `/inspect-chat` | Read-only check of a live chat's generation status. |
| `/recover-chat` | Extract a completed response from a chat URL and save to file. |
| `/search-council` | **Re-attack only** (attempt ≥2). Fan out 1 Codex + 1 Gemini + 1 Opus + 1 Extended Pro on the same packet, preserve all four memos, hand off to the regular Strategy Searcher for pure selection. Opt-in, ~3× the cost of a single search. Adapters at `scripts/council/dispatch_{codex,gemini,opus,extended_pro}.sh`. The Gemini member needs the `gemini` CLI (`npm i -g @google/gemini-cli`, then authenticate once); without it, drop that member via `--skip-member gemini`. |
| `/set-referee-targets` | Create or update `{PROOF_REPO}/referee_targets.yaml` — the per-proof registry of target journals + clearance bars that the `paper_referee` role consults. Optional (referee falls back to a generic publishability check without it). Template at `prompts/fragments/referee_targets_template.yaml`. |
| `/heartbeat` | Fallback orchestrator-pace loop (`/loop <interval>`) that wakes the orchestrator periodically. Prefer the chat watcher below; keep the loop as a long-interval safety net for very long unattended runs. |

**Waiting on a submission — the chat watcher (preferred).** Submit with `--return-after-submit`, then run `scripts/chatgpt_browser_agent/wait_chat_done.mjs --chat-url URL --out RESPONSE_FILE --port PORT` as a **background job** (Claude Code: Bash with `run_in_background: true`). The watcher exits the moment the model finishes, writes the answer as markdown with math restored to TeX, and the process exit re-invokes the orchestrator — no fixed-interval polling, no latency between the answer landing and the next role. Exit codes: `0` answer written; `1` transport/auth error; `2` timeout (partial written); `3` the chat failed (error banner, stopped response, rate limit); `4` (`--deep-research`) research finished but the report is a canvas card — harvest with `harvest_deep_research.mjs --repost-now`. `5` the turn finished with an answer shorter than `--min-stable-length` — usually a model saying an input did not upload; read it, resend the missing file into the same chat, and restart the watcher. Run one watcher per in-flight chat, and keep in-flight chats few (see *Parallelize carefully*): the watcher polls every 90 s with jitter and reloads its page only every ~18 minutes, because page reloads count against ChatGPT's rate limits. `/inspect-chat` remains the one-shot status read and `/recover-chat` the manual harvest.

## CDP Browser Scripts

Prefer the wrapper `scripts/chatgpt_browser_agent.sh` for normal proof work:

- `prepare --project-url URL [--cdp-url URL] [--add-source PATH ...] [--remove-source NAME ...]`
- `submit --project-url URL --request-file PATH --response-file PATH [--cdp-url URL] [--attach-file PATH ...] [--deep-research]`
- `recover --chat-url URL --response-file PATH [--cdp-url URL]`
- `inspect --chat-url URL [--cdp-url URL]`

**Pass `--deep-research` only when submitting the literature role** (`prompts/soft/02_literature_soft.md`). Every other role runs in Extended Pro. See "Model modes" below.

### Library / entry-point split (post 2026-05-26 lib unification)

DOM logic lives in `scripts/chatgpt_browser_agent/lib/`:

| Module | Purpose |
|--------|---------|
| `lib/model_pill.mjs` | Composer pill reading + Extended Pro / Deep Research enforcement. Single source of truth for model state. |
| `lib/composer.mjs` | Composer textarea detection (multi-candidate), chip-preserving fill (`append`), send-button fallback chain, isGenerating. |
| `lib/browser.mjs` | CDP attach (`attachCDP`) and persistent Chrome launch (`launchPersistent`). |
| `lib/auth.mjs` | Login readiness wait + single-account chooser auto-pick. |
| `lib/sources.mjs` | Durable Sources tab: list / add / remove with confirmation-dialog handling. |
| `lib/attachments.mjs` | Per-prompt composer attachments. |
| `lib/poll.mjs` | Assistant-text reading, last-turn state (`chatTurnState`: generating / error / answer), DOM→markdown extraction with TeX math (`assistantMarkdown`), stability polling, clipboard extraction. |
| `lib/throttle.mjs` | Submission pacing: every submit waits until `MPP_MIN_SUBMIT_GAP_SECONDS` (default 180) have passed since the last one on the same CDP port. |

Entry-point `.mjs` scripts are thin shims over lib:

| Script | Purpose |
|--------|---------|
| `chatgpt_browser_agent.mjs` | Main prepare/submit/recover/inspect CLI used by the shell wrapper. Supports `--deep-research` on submit. |
| `cdp_set_model_pro.mjs` | Verify or set the composer to Extended Pro/Pro before submissions. |
| `cdp_check_chat_model.mjs` | Inspect an existing chat for model/effort hints after submission. |
| `list_sources.mjs` | List visible durable project sources. |
| `cdp_add_source.mjs` | Add durable project sources (with optional `--on-duplicate replace`). |
| `cdp_remove_source_v2.mjs` | Remove durable project sources (lib handles confirmation dialogs). |
| `cdp_refresh_sources.mjs` | Remove → sleep → re-add cycle to bust ChatGPT's per-chat source cache. |
| `cdp_submit.mjs` | Lower-level single prompt submitter; supports `--deep-research`. |
| `cdp_submit_batch.mjs` | Sequential parallel-prompt dispatcher (post-refactor: now actually works; the pre-refactor version spawned a nonexistent target). |
| `wait_chat_done.mjs` | The chat watcher: waits on a known chat URL until the model finishes, writes the answer (markdown, TeX math), and exits with a status code the orchestrator branches on (see "Waiting on a submission" above). Run it as a background job. `--deep-research` keeps it waiting through DR's stop-button-less research phase. |
| `harvest_deep_research.mjs` | Harvest a **Deep Research** chat whose report is in a canvas/artifact. `--repost-now` (after research is confirmed done) reposts the packet inline, then captures it. See "Model modes" → DR harvest. |
| `cdp_inspect_chat.mjs` | Read-only live chat inspection. |
| `cdp_audit_chat_sources.mjs` | After a role finishes: list the tool calls and the account-library files the chat searched or opened; `--allow` the run's inputs and it exits 5 on any other read. See "Source isolation" below. |
| `cdp_dump_chat.mjs` | Dump every message (user + assistant) of a chat. |
| `cg_create_project.mjs` | Creates a project with project-only memory, in a tab it opens and closes. Since 2026-10-12: `/projects` → "Create" → name → the dialog's "Default memory" menu → "Project-only memory", verified checked before "Create project" (memory cannot be changed after creation). `--dry-run` stops before that click. Not part of the normal role loop. |
| `provision_inits.mjs` | Bulk INIT provisioning helper for prepared project folders, not part of the normal role loop. |

Treat `_*.mjs` and one-off diagnostic files as diagnostics, not standard workflow commands; do not commit them unless they are promoted into the documented workflow.

**Maintenance rule:** when ChatGPT's DOM changes again, fix it in the relevant `lib/*.mjs` file only. Do not duplicate DOM logic in entry-point scripts.

## Model modes

Two model modes are wired through the browser scripts:

| Mode | Used for | Wall-clock | How to invoke |
|---|---|---|---|
| **GPT-6 Pro** (legacy names "Sol Pro", "Extended Pro") | All analytical roles (formalizer, searcher, breakdown, prover, reviewer, consolidator, gatekeeper) and the Lean roles. The pipeline default. | 4–20+ min | Default. No flag. |
| **Deep Research** | Literature role only (`02_literature_soft.md`). Web-browsing + multi-source synthesis with citations. | 5–30 min (occasionally 45) | Pass `--deep-research` to `chatgpt_browser_agent.sh submit` or `cdp_submit.mjs`. |

The `/submit-role` skill picks the right flag based on the prompt file. If you invoke the browser scripts manually, the rule is: literature ⇒ DR; everything else ⇒ Extended Pro.

DR jobs do **not** use the same pill enforcement as the Pro target. The `ensureDeepResearch` function in `lib/model_pill.mjs` handles the DR-specific composer toggle (re-verified live 2026-09-21):

- DR is toggled from the composer "+" menu row "Deep research" ("Get a detailed report"); the rows are bare divs, so the lib clicks the row text with a real Playwright click.
- Since 2026-10-03 DR is a plugin ("Deep Research App"). The active chip is an app-mention atom, `span[app-mention-name="deep-research"]`, and clicking it opens Settings › Plugins, so the lib detects the attribute and never clicks "Deep research" text inside the composer. A DR chat first shows a plan card with Edit / Cancel / Start and a ~30 s countdown; it starts on its own. Right after a DR send the sent message can take more than 20 s to render, so the attachment check reloads once before reporting exit 6. The finished report renders in an iframe titled "Deep research"; its inner frame is scriptable, and `harvest_deep_research.mjs --widget-copy` now clicks its Export › Copy contents (verified 2026-10-03, 58 KB report).
- Active state is an inline, accent-coloured chip at the start of the ProseMirror composer (a `data-inline-selection-pill` atom). The pill keeps reading "6 Pro" while DR is active, so `ensureExtendedPro` explicitly removes the chip before its pill fast path.
- **Filling the composer must not replace its contents in DR mode**: `fill()` (select-all + replace) deletes the chip, and on 2026-09-21 a literature submission silently ran as a plain Pro chat that way. DR prompts are therefore inserted after the chip (`fillComposer(..., { append: true })`), and every submit path calls `assertModeBeforeSend` after filling — DR chip present for DR, pill on the Pro target and no chip otherwise — and refuses to send on mismatch.

If ChatGPT changes the DR DOM again, update `lib/model_pill.mjs` only.

**Harvesting a DR chat is different from Extended Pro** (investigated + solved live
2026-05-27; heavy DR reports need the canvas → inline-repost flow described below):

- DR's research phase shows a plan/activity UI and **no stop button**, so
  `isGenerating` reads `false` the whole time it works. `cdp_submit.mjs` therefore
  prints `Generating: NO` right after a DR submit — that is expected, not a failure.
  In the 2026-09 UI the chat first answers with a one-line acknowledgement ("Deep
  research has started working on the request.") and the job then runs inside a
  sandboxed widget (`iframe[title="internal://deep-research"]`, nested frames on
  `*.web-sandbox.oaiusercontent.com`). The plan checklist, the "Research completed in
  Nm · K citations · S searches" line and the report itself all render **inside the
  widget**; the chat DOM does not change when research finishes, so no DOM watcher can
  see completion. Confirm completion with a screenshot of the widget (or wait out the
  typical 5–30 min), then harvest with **`harvest_deep_research.mjs --widget-copy`**:
  it opens the widget's download menu, picks "Copy contents" and reads the clipboard
  (macOS; clipboard restored afterwards), yielding the report byte-identical to the
  widget's own "Export to Markdown" (validated 2026-09-21: 9-min job, 24 citations,
  42 KB). Do **not** use `--repost-now` in this UI: the follow-up goes to the chat's
  DR orchestrator (GPT-5.6 Instant), streamed half the report, and never finished.
  `wait_chat_done.mjs --deep-research` still covers the older inline/canvas flows.
- **A heavy DR job delivers its report as a canvas / artifact "document"** (collapsed card
  titled by the report's first heading, with download + expand icons, e.g.
  *"Research completed in 19m · 12 citations · 131 searches"*), **not** as chat text. While
  collapsed the report markdown is **not in the chat DOM**, so `latestAssistantText`
  (assistant-role attr / `article` scan / body scrape) returns empty and
  `wait_chat_done.mjs --deep-research` will WAIT then TIME OUT even though the report is
  finished. Only a trivial DR query (which skips the canvas flow) answers inline.
- Clipboard: on macOS the copy buttons do reach the OS clipboard under CDP (verified
  2026-09-21), but `pbpaste`/`pbcopy` must run with a UTF-8 `LANG`, otherwise every
  non-ASCII character comes back as `?` (the lib sets it). On Windows the JS-clicked copy
  was a no-op under CDP (2026-05-27), so non-darwin paths fall back to DOM extraction.
- DR chat DOM is genuinely **flaky across reloads** (the canvas card appears/vanishes;
  content lazy-renders only when the document is opened) — the "open it twice / refresh the
  URL" behavior operators have hit.
- **HARVEST THE CANVAS with `harvest_deep_research.mjs --repost-now`.** It turns DR off and
  asks the model to reproduce the finished packet INLINE as a plain-markdown message, which
  renders as a normal assistant turn that `latestAssistantText` captures cleanly (validated
  8.4 KB packet, all sections + citations + final marker). **Run it only once you have
  confirmed research finished** (look at the chat — the canvas card / "Research completed"
  line is shown); reposting mid-research would toggle DR off and disrupt the running job.
  This operator-confirmed flow is intentional — blind DR-completion detection is unreliable
  because the canvas UI is virtualized (`--auto-wait` exists but is best-effort/experimental).
- Caveat: the repost is a faithful model reproduction, not the byte-identical canvas. For
  citation-critical packets, spot-check against the open canvas document.

**Source isolation (verified 2026-09-21).** Pro chats inside a project can call an account-wide file tool (`/files/list`, `/files/search`, `/files/read`) that reaches every file ever uploaded to the account — other projects' sources, old attachments, pasted notes. Nothing in the chat UI shows this. In the Robust Trust Reset run a searcher opened two notes from earlier attempts and framed its routes against them, while it failed to find two freshly added project sources by search. So: (1) attach every input a role needs rather than relying on project sources alone; (2) when a run must be clean, say in the request that only the attached files, the paper and citable published work may be used — no file library, earlier chats, memories or connected apps; (3) after each role run `cdp_audit_chat_sources.mjs --allow "<inputs>"` and treat exit 5 as contamination (mark the answer, do not pass it downstream, rerun). A search result carries an excerpt of each file it surfaces, so a file that was surfaced but never opened has still been partly read: check the `Files surfaced by search` line as well as `Files read`. Audit each chat once, as it finishes: every audit fetches the session and the whole conversation from ChatGPT's backend, and a sweep over sixteen chats in five minutes — on top of two chats in flight and their watchers — tripped "requests too quickly" on 2026-09-21. Space audits like submissions.

**Durable sources are not a delivery channel — attach everything (2026-09-21).** Traces of the chats' file-tool calls show there is no separate path from a chat to its project's Sources tab: the one role that ran on sources alone found them through the account-wide library search, every hit tagged `surface: library` (the project's own files among copies such as `…(1).pdf` and among files from earlier attempts). The Sources tab and the leak above are one mechanism. Later that day, with the account's Library search turned off to stop the leak, two chats in that project reported they could not see the Sources tab at all: a searcher opened with "the other named project sources were not exposed", and a paper-writer's reasoning trace read "Clarified missing sources", although `prepare` had confirmed all six sources present minutes before. The audit shows the chats calling `files/list` and reading nothing. So a role sees a file **only if it is attached to the message**. Keep the Sources tab curated anyway — it is what a human opening the project reads, and the leak-control setting may change — but write every packet's input list as attachments, and tell the role to stop and say so if an attachment does not open rather than writing from memory. A role whose answer opens by apologising for missing inputs is a rerun, not a result. **Four files per message:** the model opens only the first four files of a message (the request plus three inputs) and drops the rest without any sign in the UI — seen the same day, when a seven-file writer submission lost its last three. `lib/attachments.mjs` enforces the budget (`MPP_MAX_ATTACHMENTS`, default 4) and the submit refuses a larger set; send extra inputs as a follow-up message in the same chat (pass the chat URL as `--project-url`). **Size matters too:** on 2026-09-22, submissions carrying about 300 KB of attached text lost files silently — most often the request itself, so the model saw its supporting files and asked for its instructions — and a resend into the same chat did not help once the chat already held that much. Keep attached text under about 200 KB (attach the region being worked on and the relevant extract, not whole documents), and pass `--inline-request` so the role prompt travels in the message body and cannot be the file that is dropped. The submit warns above 200 KB. **Uploads can fail after the file appears in the composer:** on 2026-09-22 ChatGPT intermittently showed "Unknown error occurred" and removed a file's tile a few seconds after it appeared, and a plain-reader gate went out without its paper. `attachFile` now waits until each upload has finished and its tile has stayed, retrying a file that vanished; the submit re-checks every tile right before sending, and afterwards checks what the sent message carries — **exit code 6** means a file is missing from the sent message: send it into the same chat as a follow-up. **Renamed uploads (2026-10-12):** a file whose name already exists in the account library comes back as `name(1).ext` or `name(20261013-014420).ext` on the tile and the sent message; the attach checks and the source audit accept that suffix.

All CDP helpers require Chrome running with `--remote-debugging-port=PORT` and Playwright installed in `scripts/chatgpt_browser_agent/node_modules/`.

**Tab hygiene (2026-06-12):** entry scripts close the tabs they create. `cdp_submit.mjs` closes its tab right after the chat URL is captured (generation continues server-side; pass `--keep-tab` to watch it live). `wait_chat_done.mjs` closes its page on done/timeout (`--keep-tab` to opt out); a page it merely *found* already on the chat is left alone. `cdp_inspect_chat.mjs` / `cdp_dump_chat.mjs` open a dedicated page and close it on exit — they must never navigate an existing tab, which could be a poller's pinned chat tab. Steady state per project Chrome: one project tab plus one tab per *currently-polled* chat.

## Chrome CDP Port Management

Each proof project must run in its **own Chrome instance** on a **unique port** to avoid interfering with other sessions. Never attach to or reuse a Chrome window belonging to another project.

**Launching a new session:**
```bash
# Windows (Git Bash)
"/c/Program Files/Google/Chrome/Application/chrome.exe" \
  --remote-debugging-port=PORT \
  --user-data-dir="$HOME/.mathpipeprover/chrome-PROJECT-profile" \
  --no-first-run --no-default-browser-check \
  "https://chatgpt.com/" &

# macOS (detaches cleanly from the shell)
open -na "Google Chrome" --args --remote-debugging-port=PORT \
  --user-data-dir="$HOME/.mathpipeprover/chrome-PROJECT-profile" \
  --no-first-run --no-default-browser-check "https://chatgpt.com/"
```

**Rules:**
- **Check existing ports first** — `netstat -ano | grep LISTEN | grep 922` (Windows) or `lsof -nP -iTCP -sTCP:LISTEN | grep 92` (macOS) to see what's in use.
- **One port per project** — never share ports across proof projects.
- **Separate profile directories** — each project gets its own `--user-data-dir` under `~/.mathpipeprover/`.
- **Inherit authentication** — to avoid re-login, copy cookies from an existing authenticated profile:
  ```bash
  # Copy auth files from an existing profile
  cp SOURCE_PROFILE/"Local State" TARGET_PROFILE/   # cookie-encryption key — REQUIRED
  # Cookies: Default/Cookies on Chrome 154 (macOS, 2026-10-03); older builds used Default/Network/Cookies
  mkdir -p TARGET_PROFILE/Default
  cp SOURCE_PROFILE/Default/Cookies TARGET_PROFILE/Default/ 2>/dev/null \
    || { mkdir -p TARGET_PROFILE/Default/Network; cp SOURCE_PROFILE/Default/Network/Cookies TARGET_PROFILE/Default/Network/; }
  cp -r SOURCE_PROFILE/Default/"Local Storage" TARGET_PROFILE/Default/
  cp -r SOURCE_PROFILE/Default/IndexedDB TARGET_PROFILE/Default/
  cp -r SOURCE_PROFILE/Default/"Session Storage" TARGET_PROFILE/Default/
  ```
  Then launch Chrome with the new profile. The ChatGPT session will be pre-authenticated.
  Find a project's URL without clicking (the 2026-10 sidebar expands a project in place
  instead of navigating): from the chatgpt.com page, fetch
  `/backend-api/gizmos/snorlax/sidebar` with the session's bearer token and read
  `gizmo.gizmo.short_url`; the project URL is `https://chatgpt.com/g/<short_url>/project`.
  **The profile-root `Local State` file is load-bearing** (verified 2026-06-12): Chrome
  encrypts `Cookies` with the `os_crypt` key stored there. Copying `Default/` alone yields
  a logged-out session because the new profile generates a fresh key and cannot decrypt
  the copied cookies. Copy `Local State` BEFORE the first launch of the new profile (or
  kill Chrome, copy both `Local State` + `Cookies`, relaunch).
- **Never kill other projects' Chrome processes** — always identify by port/PID before stopping.
- **Record port assignments** in the run's session info and in the memory system.

## Model Configuration — CRITICAL

The browser scripts enforce the current **Pro target: GPT-6 Pro** (UI verified live 2026-09-21; pill, attachments, Send/Stop buttons and chat markup re-checked 2026-09-28; whole submit/watch/audit path re-checked 2026-11-20 — the page now keeps hidden menus such as the sidebar's "Organize sidebar" mounted, with their own `menuitemradio`s, so every picker query in `lib/model_pill.mjs` is scoped to the visible model menu):

1. **Model family:** the newest family. Until early October 2026 that was the `Latest` radio; since 2026-10-12 the radios read `GPT-6`, `GPT-5.6 Sol`, `GPT-5.5`, with no `Latest` row, and the gate picks `Latest` when present, else the highest `GPT-N` radio at or above `MPP_MIN_MODEL_VERSION`. The radios sit in the picker's advanced view, reached through the `Select model` header row.
2. **Power:** the top step of the 5-step `Power` slider, labelled `Pro` ("Pro, 5 of 5").

The picker's "Select model" header then reads **"6 Pro"** (a family token plus the power level; `5.6 Pro`, `6 Extra High`, a bare `Extra High`, etc. are all wrong). Since 2026-09-28 the composer pill itself (`button[aria-label="Select ChatGPT model"]`) shows only the power level, "Pro", so the gate in `lib/model_pill.mjs` reads the pill's tier and takes the family from the header (or, failing that, the checked radio). It accepts a `Pro` tier on a family version ≥ 6, so a future `6.1 Pro` or `7 Pro` passes while a silent fall-back to 5.x is refused; override with `MPP_MODEL_FAMILY` (radio label) and `MPP_MIN_MODEL_VERSION`. Work that does not need Pro — revising prose, the plain-reader gate — can run one step lower with `MPP_POWER_TIER="Extra High"` (steps, top to bottom: Pro, Extra High, High, Medium, Instant). Every submit path re-checks the model right before sending. Verify with `node cdp_set_model_pro.mjs --port PORT --check-only`. After a ChatGPT UI change, run the submit once with `--dry-run` (every step up to Send, then the draft is cleared) before sending real work.

**Terminology note:** "Extended Pro" (to 2026-06) and "Sol Pro" (2026-07 to 2026-09) are earlier names of this target. Docs, prompt templates, function names (`ensureExtendedPro`), and slash commands (`/set-model-extended`) keep the legacy name — wherever you see "Extended Pro", read "the Pro target" (GPT-6 Pro today).

## Key Documentation

- `docs/soft_scaffolding.md` — primary smart-scaffolding operating guide
- `docs/browser_chatgpt.md` — browser transport and recovery (used by smart scaffolding)

## Durable Source Housekeeping

The orchestrator is responsible for keeping the ChatGPT project's **Sources** tab clean and current. This is not optional — stale or bloated project sources degrade every subsequent role's output.

**What belongs in durable sources** (4–6 files max):
- The paper PDF/md or conjecture statement
- A current proof-state file (updated after accepted results)
- The active route memo (only one — remove stale route memos before adding a new one)
- The objective/claim file

**What does NOT belong in durable sources:**
- Per-step packets, logs, or prover drafts (these go as composer attachments)
- Files from completed or pruned branches
- Multiple versions of the same document

**When to act:**
- After a branch completes or is pruned: remove its route memo from sources
- After a route pivot: swap the old route memo for the new one
- After a consolidator pass produces a new proof-state: refresh the proof-state source
- After scope changes: update the objective/claim if it has narrowed

**How to act:**
Use the browser agent's `--add-source` and `--remove-source` flags directly, or invoke the `/set-sources` slash command from the orchestrator session.

## Lean formalization

A Lean 4 / Mathlib post-processing module sits on top of the smart-scaffolding pipeline. It runs **after** a branch has been consolidated and produces a checked Lean artifact for the proved result.

- **Conceptual pipeline guide**: `docs/lean_pipeline.md` — READ THIS FIRST. Describes phases, per-lemma parallel branches (brainstorm → prove → review → compile → verify), gold-check asymmetry (Lean ⊆ English = FAIL; Lean ⊇ English = PASS-FLAG), orchestrator routing, audit ledger, smuggling taxonomy. Captures the PIOTR v9 (2026-05-23) session lessons.
- **Operating guide**: `docs/lean_formalization.md` — implementation details for AXLE, INVENTORY.lean conventions, state file format.
- **AXLE client.** `mathpipeprover/axle.py` wraps the AXLE Lean verification API (`https://axle.axiommath.ai/v1/docs/`). Shell surface: `mpp axle {environments,smoke,check,verify-proof,sorry2lemma,repair-proofs,merge,disprove,extract-decls}` — see `mpp axle --help`.
- **Role templates** in `prompts/soft/80-8f_lean_*_soft.md` — generators + reviewers for structurer, dep_audit, formalizer, meaning_check, prover (80–88), plus auditors: inventory_match (89), headline_translation (8a), smuggling_check (8b), design_brainstorm (8c), per-theorem audit (8d), paper feedback (8e), gold check (8f). All translation-discipline prompts include `prompts/fragments/lean_translation_discipline.md`.
- **Orchestrator skills** in `.claude/commands/lean-*.md`: `/lean-formalize-init`, `/lean-structure`, `/lean-dep-audit`, `/lean-verify-deps`, `/lean-formalize`, `/lean-prove-lemma`, `/lean-merge`, `/lean-final-check`, `/lean-status`, `/lean-inventory-match`, `/lean-headline-translation`, `/lean-smuggling-check`. The verification step (`/lean-verify-deps`) spawns a Codex CLI 5.5 thread (or Opus 4.7 sub-agent fallback) to iterate AXLE checks without round-tripping through Extended Pro.
- **Browser tooling** in `scripts/chatgpt_browser_agent/`: `cdp_refresh_sources.mjs` (cache-bust + re-upload), `wait_chat_done.mjs` (chat-ID-pinned poller, hardened 2026-05-23), and `cdp_submit_batch.mjs` only after validating it against the current submit helper.

Lean formalization is the main exception to the no-subagents rule: subagents may be used for Lean/Mathlib search, AXLE iteration, and Lean proof-file engineering. That exception does not apply backward to formal analytical proof roles; those stay on Extended Pro.

**Setup the orchestrator should verify before invoking Lean tooling:**

- `AXLE_API_KEY` must be in `.env` (auto-loaded by the CLI). Get a key at `https://axle.axiommath.ai/app/console`.
- Default Lean toolchain is `lean-4.29.0`. Override per-call with `--environment` or globally via `AXLE_DEFAULT_ENV`.
- Per-paper Lean state lives in `{PROOF_REPO}/lean/` (NOT inside MathPipeProver). Audit trail at `{PROOF_REPO}/lean/axle_log.jsonl` — pass `--log-path` to `mpp axle …` to populate it.

**What AXLE does *not* do.** AXLE does not translate English to Lean and does not search for proofs (`repair_proofs` is single-tactic-shot, default `grind`). All formalization and proof-search intelligence lives in LLM roles (Extended Pro via `external_agent`) — AXLE is the compile/verify backend only. AXLE also cannot import non-Mathlib libraries: support lemmas must be inlined into the submitted source, and load-bearing non-Mathlib results live in `{PROOF_REPO}/lean/support/INVENTORY.lean` and are prepended/merged at submit time.

**Exit codes for `mpp axle check` and `mpp axle verify-proof`:** 0 = compile succeeded; 2 = HTTP succeeded but Lean compile failed (`okay: false`); 1 = transport/auth/network error. Skills can branch on these.
