# Current Roadmap

> Last updated: 2026-11-30

## Current state

Mini Harness Core has reached local release readiness:

- Runtime, Session, Tools, Provider adapters, and Agent Loop are implemented.
- MockProvider, DeepSeekProvider, WebSearch, and a minimal TUI are available.
- Format, typecheck, test, build, and offline Demo verification pass locally.
- GitHub Actions is configured for Ubuntu, macOS, and Windows.
- Remote CI and final stage-6 close-out remain pending.

## Non-goals

The project is not yet a full crawler product. It does not include:

- WebFetch or Fetch / Parse / Extract tools
- crawler task strategy
- Session persistence
- LLM retry, cancellation, or structured error classification
- enhanced UI
- database or distributed task queue

## Next small stages

Choose exactly one at a time:

1. Design the minimal Crawler Tools interface: Fetch / Parse / Extract boundaries, inputs, outputs, and safety limits; no network implementation in the design stage.
2. Stabilize WebSearch: structured errors, optional cancellation, timeout, and clearer multi-backend composition semantics.
3. Design LLM error classification for future retry and cancellation.
4. Design Session persistence as an adapter boundary before selecting storage.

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
