# Local Bench

`benchmarks/local-bench/` is the local benchmark runner and evaluator. It is intentionally
dataset-version agnostic: `benchmarks/phase-h-v1/`, `benchmarks/phase-h-v2/`, and future datasets
are data directories, while this tool stays in one place.

## Usage

```bash
npx tsx benchmarks/local-bench/run-local.ts \
  --dataset benchmarks/phase-h-v1 \
  --runner apps/runner/bin/crawler-agent-runner \
  --baseurl "$DEEPSEEK_BASE_URL" \
  --key "$DEEPSEEK_API_KEY" \
  --output /path/to/run-output \
  --profile balanced
```

`--dataset` expects a directory containing `cases.jsonl` and `gold.jsonl`; `manifest.json` is
optional. `--cases`, `--gold`, and `--manifest` can override individual paths.

## What it does

1. Reads each question from `cases.jsonl`.
2. Starts the configured runner for each question in a clean process.
3. Parses the runner's `<hb_result>` and captures its trace.
4. Copies the Harness trace and the Runner's temporary H1 RunStore trace into the output directory.
5. Computes mechanical scoring from `gold.jsonl` and writes `results.jsonl` plus `summary.json`.
6. Records wall time, token usage, Provider attempts, tool calls, status and score hints.

The `must_include_groups` / `must_not_include` result is only a mechanical hint. Final answer
quality must be reviewed against the dataset's `rubric` or by a human/LLM grader.

## Relationship to Harness Bench

- `benchmarks/local-bench/` is our own local evaluation tool; it does not connect to the Harness
  Bench platform.
- `apps/runner/bin/crawler-agent-runner` is the executable interface used by both this tool and
  external Harness Bench clients.
- `benchmarks/harness-bench` is the external platform client binary. It is a local tool and is
  not committed to this repository.
- `benchmarks/README.md` documents the external Harness Bench client, not this local evaluator.
