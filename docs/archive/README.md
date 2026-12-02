# Archive

This directory stores frozen historical documents. Archived files are not current development guidance.

## Structure

```text
docs/archive/
  README.md
  FROZEN.md
  2026-11-29-mini-harness-core/
    README.md
    MANIFEST.sha256
    development-log.md
    dsh-analysis.md
    progress/
    stages/
  2026-12-01/
    README.md
    MANIFEST.sha256
    current-roadmap.md
    0007-cleanup-and-release.md
```

## Snapshots

- `2026-11-29-mini-harness-core/`: frozen records for the Mini Harness Core milestone.
- `2026-12-01/`: documents superseded by `docs/current-status.md` and `docs/development-guide.md`.

## Current Authority

Use these files for current development:

- `docs/current-status.md`
- `docs/architecture.md`
- `docs/development-guide.md`
- `docs/development-constraints.md`
- `docs/release-checklist.md`

## Rules

1. Do not modify frozen files.
2. Do not cite frozen files as current architecture or roadmap authority.
3. Open archived files only for historical audit or recovery.
4. Record new direction in current documents, not by editing archived history.
