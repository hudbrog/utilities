# English Learning SRS

Offline-first vocabulary trainer for a Russian-speaking child learning English. The project is deployed as a GitHub Pages PWA at:

<https://hudbrog.github.io/utilities/>

## Current state

The default route runs the child-facing study loop, while `#parent` provides the parent controls and `#diagnostics` retains the Stage 0 device checks. The diagnostic route validates:

- installed home-screen launch;
- complete offline app-shell caching;
- Russian and English speech synthesis;
- Russian and English one-shot speech recognition with up to five alternatives;
- feature-detected on-device speech language-pack APIs;
- IndexedDB persistence across relaunch, reboot, and static releases;
- a locally saved physical-device gate checklist and downloadable JSON report.

The domain layer includes the validated curriculum contract, exact answer normalization, deterministic distractors and exercise policy, an automatic FSRS-6 scheduler, local-calendar due-date arithmetic, STT-problem evidence tracking, deterministic session generation, backlog suppression, and in-session remediation insertion. FSRS runs independently per translation direction at 90% desired retention; its behavior and lazy migration are documented in [`docs/scheduling.md`](docs/scheduling.md). These modules are deliberately independent of React, Dexie, browser APIs, and the wall clock.

The Phase 2 storage foundation under `src/infrastructure/db` provides the versioned learner database, curriculum reconciliation, resumable materialized queues, atomic and idempotent answer commits, introduction-ledger accounting, and validated backup/restore. Stage 0 diagnostic records remain in their separate database.

The study loop includes persisted resume/reveal state, deterministic answer options, automatic correct-answer TTS and advancement, wrong-answer replay and remediation, progress, a simple chunk summary, and the mature three-attempt STT flow with non-penalizing multiple-choice fallback. Session ordering separates opposite directions of the same concept whenever possible, and a transition guard prevents rapid repeat taps from answering the next question.

For spoken answers, press the microphone to start and press **Готово** when finished. The second press stops capture while the browser finishes recognizing the recorded speech. Final results are handled immediately without waiting for the recognition-end event; empty recordings allow a retry without consuming an attempt. Leaving the study or diagnostic screen cancels any active recording.

The parent route (`#parent`) provides today's workload, learner settings, difficult-word inspection, directional progress and attempt history, answer overrides, STT-problem reset, explicit PWA update checks, and validated backup/restore. Parent settings show the running build version and can force a service-worker update check; a discovered build is installed only after the parent confirms the reload. It also exposes the production curriculum one unit at a time for review: translations can be accepted, edited, excluded, exported, and approved before a unit is allowed into learner sessions. Multiple approved units can then be active together and supply new words in unit order. Review decisions and unit approvals survive app restarts and are included in backups.

The committed seed contains 1,372 LLM-reviewed proposals across 62 Duome-derived units. The resumable generation, independent review, incremental parent approval, validation, and assembly workflow is documented in [`docs/curriculum/README.md`](docs/curriculum/README.md). Unreviewed proposals are never question targets or correct answers, but non-excluded proposals may safely enlarge the multiple-choice distractor pool.

The parent **Курс** screen also supports Academy Stars 1 (263 vocabulary entries in 22 independently selectable core/extra blocks) and additional JSON curricula. Import previews reuse matching word identities and existing directional progress, ask about ambiguous matches, and leave new blocks inactive until the parent starts them. Active sources share one daily quota and alternate new vocabulary; a shared word is introduced only once. Imported curricula and their identity mappings are included in backup version 4. See [`docs/curriculum/multiple-sources.md`](docs/curriculum/multiple-sources.md) for the import contract, matching policy, and limitations.

The previous math trainer is preserved at [`/utilities/legacy/math-trainer.html`](https://hudbrog.github.io/utilities/legacy/math-trainer.html).

## Local development

The PWAs use Node.js 24 and Corepack. The full test suite also needs Go 1.23 or newer and a C compiler for SQLite.

With NVM installed (Linux, macOS, or WSL), select the project's Node version first:

```bash
nvm install
nvm use
```

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

Production checks:

```bash
pnpm typecheck
pnpm test
pnpm build
pnpm build:verify
```

Vite is intentionally configured with `base: "/utilities/"`. Do not replace this with `/`: GitHub Pages serves this repository as a project site.

## Duome archive inspection

The archive contains two JSON files. After extracting them, reproduce the Stage 0 report with:

```bash
pnpm curriculum:inspect -- \
  --course /path/to/enfromru141.json \
  --words /path/to/enfromru141-words.json \
  --output docs/stage-0/import-shape-report.md
```

See [`docs/stage-0/import-shape-report.md`](docs/stage-0/import-shape-report.md) for the findings. The source archive is not committed.

## Deployment

Pushes to `main` run the pinned GitHub Pages workflow. It installs from the lockfile, type-checks, tests, builds, verifies the `/utilities/` URLs, and deploys only `dist/`.

### English pronunciation

The Duolingo and Academy Stars vocabularies include prerecorded American English
from Kokoro v1.0 (`af_heart`). The PWA downloads the complete set on its first
online installation. In the parent settings, **Готово без интернета** means
the service worker is ready and all English audio packs are cached.

During study, English prompts play aloud and have a replay button. Russian
prompts appear as text. Tap the speaker beside an English choice to preview it,
or tap the choice itself to submit it and hear it. Custom English vocabulary
without a recording uses the system voice.

Tap **Отметить звук** to save the last pronunciation you heard. Open
**Для взрослого → Слова → Проверить произношение** to replay flagged words
and clear them after review. Flags work offline and are included in backups.

The generated assets are checked in. A normal build needs only the usual JS
dependencies. To add or correct a recording, see [the generator](tools/pronunciation/README.md).

## Russian spelling and multiplication

Three independently installable PWAs share the review state transitions in
`src/core/review.ts`, FSRS-6, the study calendar, and queue helpers. English
keeps its existing URL, manifest identity, database and backup format.

| App | Pages path | Content |
| --- | --- | --- |
| English | `/utilities/` | Existing Duolingo and workbook curricula |
| Russian | `/utilities/russian/` | 263 two-slot spelling exercises for grades 1–4 from «Школа России» |
| Multiplication | `/utilities/multiplication/` | 10 parent-selected blocks, one per first factor, with 100 independently scheduled ordered facts |

Each subject has its own worker, icons and IndexedDB database. All three
parent areas provide workload and progress, course selection, settings, device
diagnostics, backups, and manual updates for the current install. Microphone
access is tested on demand. A practice backup restores only to its own subject
and includes the current session. English keeps its existing backup format. Parents choose
which groups introduce new cards, the daily allowance and the session length.
Previous cards remain eligible for review. A wrong answer returns later in the
same session without changing its FSRS schedule a second time.

Run `pnpm dev:russian` or `pnpm dev:multiplication` to develop one of the new
apps. The normal build produces all three in a single Pages artifact.

The Russian curriculum in `src/subjects/russian-words.json` supplies the mask,
four pairs of slot values and the correct pair for each entry. A hyphen in
either slot contributes zero letters, including when it occurs in the correct
answer. The child chooses between four complete spellings. For entries with
an example sentence, the target is hidden in the on-screen sentence and the
audio button plays the full sentence. Other cards play the word. Both kinds
of hints work offline and can be repeated without affecting the score.
Grade 1 is selected initially. Parents can enable any combination of grades in settings.

Multiplication starts with no active blocks. Block 6 introduces `6 × 1` through
`6 × 10`. The two orders of a fact have separate review schedules. Within each
order, scheduled reviews alternate between choosing a product and choosing an
expression. Reverse questions draw distractors from the current and selected
blocks and exclude every other expression that yields the target product.

With at least one block selected, **Бесконечный режим** is available on the
multiplication home and completion screens, even after the daily allowance runs
out. Each round shuffles all facts in the selected blocks and switches each
fact's question format. **К началу** ends the practice. This mode runs in
memory and leaves the daily session, allowance and review schedule untouched.

## Optional home server

See the [Go and SQLite parent dashboard guide](parent/README.md) for Docker Compose, HTTPS,
pairing, migration and recovery. All three trainers start in standalone mode.
They keep their schedules and lessons locally. A paired trainer can share
reports only, or receive a versioned study plan between lessons.

Russian and multiplication backups now include answer history (v2). Older
backups still import. English retains backup v4 with optional answer metadata.
Restoring a backup disconnects the installation to avoid publishing older progress.
