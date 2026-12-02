# Definition of Done

This is the shared meaning of "done" for the Interactive Marketing Platform. It applies in every
sprint and every phase of `docs/execution-plan.md`. It is built from rules the project already has
(`CLAUDE.md`, ADR-F002, ADR-F009, ADR-F010, ADR-P001, the CI workflow and the Zephyr set-up), so
nothing here is new policy. Where a rule is not yet enforced by a tool, the table says so.

How to read the tables: **CI** means a GitHub Actions job fails the pull request. **Review** means
the author states it in the pull request and the reviewer checks it. **Manual** means a person does
it and records it.

Done is binary. A story that meets all of the story level is done; one that misses a single item is
not, and does not count in the sprint.

## 1. Story level (every pull request)

A story is done only when its pull request is merged into `main` and all of these are true.

### Process

| #   | Criterion                                                                                                                              | Check  |
| --- | -------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| S1  | Work was done on a `feat/`, `fix/`, `chore/` or `docs/` branch and merged by pull request. Nothing was pushed to `main` directly.      | Review |
| S2  | One focused change per pull request. A drive-by fix to unrelated code goes on its own `chore/` branch.                                 | Review |
| S3  | Commits and the PR description carry no `Co-Authored-By` or "Generated with" lines. No secrets in the repository; they live in `.env`. | Review |
| S4  | The PR description states what changed and why, cites the ADR or spec requirement it applies, and says what was and was not tested.    | Review |
| S5  | Every acceptance criterion in the Jira story is met and the story links to the PR.                                                     | Review |

### Quality gates

| #   | Criterion                                                                                                                                                                        | Check  |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| Q1  | Lint, format check and typecheck pass (`Lint, format and typecheck` job).                                                                                                        | CI     |
| Q2  | New behaviour has automated tests, including the failure and edge cases, not only the happy path. Tests pass in the UI kit, web and API jobs.                                    | CI     |
| Q3  | API tests ran against a real PostgreSQL with the migrations applied. Migrated objects, row-level security and ids are verified (`db:verify`, `db:check`).                        | CI     |
| Q4  | Failures CI reports in code related to the story are fixed on the same branch before new work starts (Boy Scout rule). Failures in unrelated code get their own `chore/` branch. | Review |
| Q5  | No test was skipped, deleted or weakened to get a green result.                                                                                                                  | Review |

### Engineering baseline

| #   | Criterion                                                                                                                                                                                          | Check       |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| E1  | Every `id` and id-reference column is a UUID (`check-uuid`). Schema changes ship as reviewed migrations, never edited by hand in a database.                                                       | CI          |
| E2  | Tenant tables are reached only through `withTenant`. `platformDb` and `systemDb` are not used outside the allowed modules. Raw SQL uses tagged templates only; unsafe variants are banned by lint. | CI + Review |
| E3  | A new tenant table has row-level security, policies and grants, and a cross-tenant test showing one business cannot read or change another's rows.                                                 | CI + Review |
| E4  | Inputs are validated with Zod at the HTTP boundary. Permissions are enforced on the server, not only hidden in the UI. Errors do not leak internals.                                               | Review      |
| E5  | Security-relevant actions write an audit row holding identifiers and role only, never secrets, tokens or personal content. Tokens are stored hashed.                                               | Review      |
| E6  | Changes to the API, data model or a module update that module's `MODULE.md` and, where scope changes, `docs/execution-plan.md`.                                                                    | Review      |

### Frontend (when the story touches `apps/web` or `packages/ui`)

| #   | Criterion                                                                                                                                                                                                                                                                            | Check       |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- |
| F1  | Existing `Ui*` components were searched first and reused or extended; no raw `<button>` or `<input>` in features. A new component has a registry entry and a gallery demo (ADR-F002). The registry and gallery rule is enforced by tests; the raw-control rule is checked in review. | CI + Review |
| F2  | After changing a `@imp/ui` component's props, slots or events, the catalogue and generated files are regenerated and committed; after editing `tokens.json`, the tokens are rebuilt.                                                                                                 | CI          |
| F3  | Semantic tokens only (`var(--ui-*)`), logical CSS properties, no hard-coded colours or sizes, no `v-html`. The UI kit checks run in CI for `@imp/ui`; feature code is checked in review.                                                                                             | CI + Review |
| F4  | Strings come from the catalogue (`i18n`) or props. Every empty, loading, error and forbidden state uses `UiSystemState`; status uses `UiStatusChip` vocabularies.                                                                                                                    | Review      |
| F5  | The UI is permission-honest: actions a role cannot use are hidden or disabled, and the server still enforces them.                                                                                                                                                                   | Review      |
| F6  | Accessibility is part of the work, not a later phase (ADR-F010): native elements first, labelled inputs, keyboard operable, visible focus, 44 px / 32 px targets, reduced motion respected. The axe sweep over gallery demos passes.                                                 | CI + Review |
| F7  | Public pages stay server-rendered and signed-in pages stay client-rendered; no module-level mutable state in code that can run on the server (ADR-F009). Participant form state is not stored in browser storage.                                                                    | Review      |
| F8  | The change was looked at in a browser at phone and desktop width, or the PR says plainly that it was not.                                                                                                                                                                            | Manual      |

### Test management (Zephyr)

| #   | Criterion                                                                                                                                                  | Check  |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| Z1  | The story's tests are reported to Zephyr from the CI run (the `Report test results to Zephyr` job).                                                        | CI     |
| Z2  | Cases created from those tests are Approved and assigned to the project owner, and carry steps, input data and expected results after the steps sync runs. | Manual |
| Z3  | The manual cases for the story (anything a Vitest test cannot cover) have been run in a test cycle and recorded.                                           | Manual |

Z2 and Z3 are the only story items that run after merge, because the steps sync reads tests from
`main`. A story is not counted in the sprint until they are done.

## 2. Sprint level

A sprint is done when every committed story meets the story level and the following hold. The sprint
length is set by the team; this definition does not depend on it.

| #   | Criterion                                                                                                                                                                                            | Check  |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| P1  | `main` is green: the CI run on its latest commit passes all jobs. A red `main` is fixed before new stories start.                                                                                    | CI     |
| P2  | No story is carried as "almost done". Unfinished stories move back to the backlog with a note on what is left.                                                                                       | Review |
| P3  | Zephyr is in step with the repository: no Draft cases, every case has an owner, the steps sync reports 0 unmatched tests and 0 failures, and cases that have never run or are Blocked have been run. | Manual |
| P4  | The sprint's decisions are written down: a new or changed ADR for any architecture or product decision, and `CLAUDE.md` or the plan for any change to how the team works.                            | Review |
| P5  | A demo of the working increment from `main` (not from a branch) was shown, and anything that could not be shown is listed.                                                                           | Manual |
| P6  | Known defects and open points are recorded in Jira with severity; none that blocks the sprint goal remains open.                                                                                     | Review |
| P7  | Dependencies added in the sprint are pinned and at least 14 days old (ADR-F011), and the reason for each is in its PR.                                                                               | Review |
| P8  | The daily log and the Zephyr summary report are updated with the sprint's numbers.                                                                                                                   | Manual |

## 3. Phase and release level

A phase in `docs/execution-plan.md` is done when its **Exit** line is met and these hold. A release
to real users adds the rest.

| #   | Criterion                                                                                                                                                                                                                 | Check  |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| R1  | The phase's Exit condition in the execution plan is met and the plan's "progress" notes are updated.                                                                                                                      | Review |
| R2  | The cross-tenant test suite passes with every route covered, and the database checks pass.                                                                                                                                | CI     |
| R3  | ADRs for the phase are Accepted, not Proposed, and any sign-off they name is recorded. ADR-P001 still needs Architect and Legal sign-off and ADR-R001 is still Proposed; both must be settled before release.             | Review |
| R4  | Phase 3 trust controls are in place before any public release: rate limiting, CAPTCHA with an accessible alternative, duplicate controls, consent, erasure and export (plan, phase 3).                                    | Review |
| R5  | Accessibility has been audited by people: NVDA, VoiceOver on iOS, TalkBack, keyboard only and 200% zoom (UI-A11Y-15). Browser-level axe, 320 px reflow and visual snapshot checks are added to CI; they do not exist yet. | Manual |
| R6  | Operational readiness: health endpoints, graceful shutdown, outbox backlog alert, logging with redaction, backup and restore tried once.                                                                                  | Manual |
| R7  | Security review done: no open high or critical finding, secrets rotated, production configuration reviewed, roles provisioned by script.                                                                                  | Manual |
| R8  | Release notes list what changed, the migrations to run and how to roll back.                                                                                                                                              | Review |

## 4. Gaps the team should close

These are things the definition asks for that nothing enforces yet.

1. No coverage threshold exists. Add one per package once a baseline is measured, rather than guess a number.
2. Browser-level accessibility, reflow and visual checks (ADR-F010) are not in CI.
3. Z2, Z3 and P3 depend on someone running the Zephyr actions after merge; consider a scheduled run.
4. The plan names pnpm and several Phase 0 items (observability baseline, load tests) that are not done.
5. Sprint length, ceremonies and the Jira workflow states are not written down; this document does not set them.

## 5. Changing this definition

Change it by pull request with the reason, like any other project document. A change takes effect
from the next sprint, not the current one.
