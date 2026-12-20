# Manager and task-setter workflow

The manager-architect sets tasks and owns semantic acceptance. ProPR GPT/Codex executors implement them; GitHub Actions verifies the exact head; the manager may drive stable releases under the owner’s standing approval. Executor instructions and development preflight remain in [AGENTS.md](../AGENTS.md).

## Start with the outcome

Describe the observable outcome and evidence that would prove it. Read the current implementation and relevant documentation, identify the boundary that owns the behavior and the behavior that must remain intact. Address an architectural problem at its owning boundary rather than issuing a point fix that leaves the problem in place.

## Make an issue ready

Before applying `AI`, record the baseline SHA and observed behavior, and resolve the contract so the executor has no architecture choice left to make. Scope one coherent increment, identify merged prerequisites and name overlapping work. Map each acceptance criterion to the cheapest check that could falsify it, including a reviewer check where judgment is required. State that there is no release or version bump, except for release PRs. Link to [AGENTS.md](../AGENTS.md) instead of copying its rules into the issue.

For research, specify the decision to make, method, bounds, deliverable and stop condition. If material input is missing, resolve it before applying `AI`.

Use checks suited to the claim, following [targeted preflight](development.md#targeted-preflight-and-diagnostics). Examples of existing checks are:

- Documentation and architecture claims: reviewer inspection of the relevant files and diff. `CI` job `changes` classifies documentation-only changes; it is not a documentation lint or semantic review.
- TypeScript behavior: `npm run typecheck && npm run lint`, plus the relevant GJS test described in the preflight. The required `CI` job `required / GNOME 51 build and package` runs `./scripts/ci-static.sh` in Fedora 45 with GNOME 51.
- Installer behavior: `bash scripts/test-install-extension.sh`; diagnostics: `python3 tests/host-diagnostics.py` or `python3 tests/profile-shell.py`, as applicable.
- Shell UI or lifecycle: `bash scripts/run-smoke-test.sh` and the appropriate fixture in the preflight. The `GNOME 51 hosted smoke probe` job `hosted-fedora-container-probe` is diagnostic, not real-host acceptance. For rendered UI, use `bash scripts/capture-screenshots.sh` and inspect the artifacts.
- Real Bluefin behavior: the owner performs the applicable [GNOME 51 host verification](gnome51-verification.md); container fixtures cannot establish it.

## ProPR integration

Apply `AI` only to a ready issue, with a model label if used. `AI-processing`, `AI-done` and `propr` labels describe integration state, not acceptance. Every owner comment on a ProPR PR launches a follow-up run: use actionable corrections only, beginning `Manager review: ...`. Put informational comments in the issue or start them with `<!-- propr-ignore -->` on a line by itself. Use slash commands only after verifying that they work in this repository. Never push to ProPR branches.

## Completion-first cycle

Resolve release or security blockers first, routing owner-only decisions to Vyachean. Review and accept existing work before admitting new work. Route CI failures using the actual failing job and step evidence; distinguish implementation failures from environment or CI ownership. Admit only independent, non-overlapping, ready work; defer discretionary work while acceptance is backed up. Deduplicate triggers and corrections by issue and head. End the cycle when nothing useful is authorized.

## Review the current head

Review the exact current head against the outcome and acceptance criteria: does it achieve the goal, fit the documented architecture, preserve intended behavior, avoid unnecessary mechanisms and dependencies, and include tests capable of detecting an incomplete implementation? Check for stale documentation and respect the GNOME Shell 51 constraints and evidence boundaries in [development and testing](development.md) and [host verification](gnome51-verification.md). A green check never overrides a semantic defect.

## Correct and reassess

Classify a finding as an implementation defect, missing test, documentation drift, new design decision or invalid assumption. For the first three, send a bounded correction with exact evidence and the expected result. For a new design decision or invalid assumption, resolve the contract before asking for implementation. Before a second recurrence of the same failure, reassess the cause, contract and proof method. Route environment and CI problems to their owner rather than repeatedly asking an executor to fix symptoms.

## Merge and complete

Squash-merge only after semantic acceptance and all required checks are green on the exact final head and the branch is up to date with the base. Immediately before merging, recheck the live head SHA and its checks; merge using the reviewed `sha`. Do not use auto-merge or merge owner-authored PRs. A merge is not completion while any acceptance criterion remains unverified; record the missing evidence and its owner.

When `main` has unreleased user-visible product changes, required CI is green and nothing else is ready to merge, the manager may drive at most one stable release per cycle, batching merged work. Follow [the independent release process](independent-release.md) exactly: delegate the version-bump, release-notes and request-file PR to ProPR as an ordinary ready issue, then review and squash-merge it like any PR. The manager may apply required labels, request files and `workflow_dispatch` runs. Verify the published release, asset and SHA-256 digest, and report the version.

The owner’s standing approval covers maintainer approval steps. Never assert an unperformed check, including real-host acceptance; such steps must be explicitly owner-waivable, and the waiver must be recorded with the evidence actually produced. Never move or recreate tags, overwrite published assets, bypass required checks or change repository settings.

## Report

Keep each cycle report short: merged work with head SHA; work sent back with findings; dispatched work; released version; and owner-only items, including real GNOME-session verification and blockers with their resumption conditions.
