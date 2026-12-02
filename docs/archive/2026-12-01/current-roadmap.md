# Current Roadmap

> Last updated: 2026-12-01

## Current state

Mini Harness Core stage 6 is complete:

- Runtime, Session, Tools, Provider adapters, and Agent Loop are implemented.
- MockProvider, DeepSeekProvider, WebSearch, and a minimal TUI are available.
- Format, typecheck, test, build, and offline Demo verification pass locally.
- GitHub Actions is configured for Ubuntu, macOS, and Windows.
- GitHub Actions passed on Ubuntu, macOS, and Windows for commit `01c1381`.
- Cross-platform line endings are normalized through `.gitattributes` and Prettier `endOfLine: lf`.
- Historical development records are frozen under `docs/archive/` and must not be read during normal development.
- DeepSeek tool-call protocol conversion was fixed; real DeepSeek + Tavily search has been verified.
- Authoritative current status is documented in `docs/current-status.md`.

## Missing capability map

The project is not a full crawler agent yet. The remaining capability layers are:

### 1. Crawler tools layer — highest priority

- URL validation
- WebFetch / page fetch
- HTML parsing
- field extraction
- link discovery
- response size limits
- timeout control
- redirect limits
- private-network protection
- site rules and rate control

### 2. Crawler Agent layer

- crawl task descriptions
- URL queue and task context
- crawl depth / result-count limits
- visited-URL set
- tool-selection policy
- interruption and resumption
- structured final results

### 3. Persistence layer

- Session persistence
- run-record persistence
- crawl-result storage
- task recovery
- deduplication records
- event log

### 4. LLM robustness layer

- unified error classification
- retry policy
- timeout control
- AbortSignal
- streaming output
- token / cost accounting
- model protocol compatibility tests

### 5. Task execution layer

- long-running tasks
- concurrency or serial policy
- task queue
- task state
- stop / resume / retry
- resource limits

### 6. UI / CLI layer

- richer CLI or Web UI
- task input
- task state display
- event stream display
- result export

UI must access Core through an Application/API boundary, not directly.

### 7. Safety and compliance layer

- `robots.txt` checks
- allowed-domain policy
- rate limiting
- private-IP protection
- response size limits
- credential redaction
- log redaction
- UA / user-identification policy
- awareness of site terms and legal constraints

## Multi-search backend design requirements

A real multi-backend WebSearch needs:

1. provider identity on each result
2. canonical-URL deduplication
3. an explicit fusion strategy, such as provider order, weighted merge, interleaved merge, or Reciprocal Rank Fusion
4. an explicit backend failure policy: ignore, degrade, return partial results, or fail overall
5. independent timeout and cancellation per backend
6. clear `maxResults` semantics, preferably final-result count after fusion
7. optional rank or score metadata when a fusion strategy needs it

## Non-goals

The project is not yet a full crawler product. It does not include:

- WebFetch or Fetch / Parse / Extract tools
- crawler task strategy
- Session persistence
- LLM retry, cancellation, or structured error classification
- enhanced UI
- database or distributed task queue

## Next stages

The stage execution order is defined in `docs/development-guide.md` (stages A–I). This file retains the capability map only.

## Required verification

Before closing any development stage:

```sh
npm run check
```

For a clean checkout or CI-equivalent validation:

```sh
npm ci
npm run build
npm run check
node apps/demo/dist/index.js
```
