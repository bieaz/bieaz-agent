# Release Checklist

This checklist is used before closing a development stage and before publishing a milestone.

## 1. Source state

- [ ] `git status --short` is empty, or every uncommitted change is understood.
- [ ] The intended milestone changes are reviewed locally.
- [ ] No secret, cookie, log, cache, local database, or runtime data is tracked.
- [ ] `.env` is ignored and only `.env.example` is tracked.
- [ ] Temporary/debugging code and obsolete dependencies are removed.

## 2. Reproducible verification

- [ ] Node.js 22+ and npm 10+ are available.
- [ ] `npm ci` succeeds in a clean checkout.
- [ ] `npm run build` succeeds before typechecking composite workspace references.
- [ ] `npm run check` succeeds (format check, typecheck, tests, and build).
- [ ] `node apps/demo/dist/index.js` succeeds.
- [ ] CI runs the same core checks on Ubuntu, macOS, and Windows.
- [ ] The latest verification command, date, Node version, npm version, and commit are recorded in the stage log.

## 3. Documentation

- [ ] README describes the current milestone, setup, commands, demo behavior, boundaries, and extension model.
- [ ] `docs/architecture.md` matches the implemented dependency direction and module responsibilities.
- [ ] `CHANGELOG.md` records the milestone changes and known limitations.
- [ ] The stage progress log records what was completed, what was not, verification, and next steps.
- [ ] No documented command depends on a machine-specific absolute path.

## 4. Release boundary

- [ ] The current milestone is not described as a full crawler product.
- [ ] Core has no dependency on a concrete crawler, search service, UI, or storage implementation.
- [ ] The TUI remains frozen at its teacher-required minimum form.
- [ ] No unnecessary framework or dependency is introduced.
- [ ] Breaking API or behavior changes are explicit in the changelog.

## 5. Milestone close-out

- [ ] All in-scope stage acceptance items are checked or have a recorded reason.
- [ ] Remaining work is recorded as independent, small follow-up stages.
- [ ] The user has approved commit/publish actions when those actions are required.
