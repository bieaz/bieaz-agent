import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runLocalBenchmark } from './run-local.js'

const directories: string[] = []

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

describe('local bench runner', () => {
  it('runs each case in order, copies traces, evaluates answers, and redacts secrets', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'local-bench-'))
    directories.push(directory)
    const casesPath = join(directory, 'cases.jsonl')
    const goldPath = join(directory, 'gold.jsonl')
    const runnerTemp = join(directory, 'runner-temp')
    const traceOriginalPath = join(runnerTemp, 'trace-run-1.jsonl')
    const h1TraceOriginalPath = join(runnerTemp, 'run-store', 'run-1', 'trace.json')
    const outputDirectory = join(directory, 'output')
    const cases = [
      {
        id: 'bench-test-01',
        category: 'structured-data',
        difficulty: 'medium',
        language: 'zh-CN',
        as_of: '2000-01-01',
        probe_tags: ['json-api'],
        question: 'What is the answer?',
      },
    ]
    const gold = [
      {
        id: 'bench-test-01',
        answer: '42',
        must_include_groups: [['42']],
        acceptable_variants: [],
        must_not_include: ['wrong'],
        sources: [],
        rubric: 'Answer must be 42.',
        notes: '',
      },
    ]
    await writeFile(casesPath, `${cases.map((item) => JSON.stringify(item)).join('\n')}\n`, 'utf8')
    await writeFile(goldPath, `${gold.map((item) => JSON.stringify(item)).join('\n')}\n`, 'utf8')
    await writeFile(
      join(directory, 'manifest.json'),
      JSON.stringify({ snapshot_date: '2000-01-01', question_count: 1 }),
      'utf8',
    )

    const runTrace = {
      schemaVersion: 1,
      source: 'session-events-result',
      authoritativeSources: ['session.jsonl', 'events.jsonl', 'result.json'],
      runId: 'run-1',
      sessionId: 'session-1',
      status: 'completed',
      startedAt: new Date(0).toISOString(),
      completedAt: new Date(1).toISOString(),
      events: [],
      sessionRecordCount: 1,
      usage: {
        status: 'reported',
        usage: { inputTokens: 30, outputTokens: 12, totalTokens: 42 },
      },
      steps: [],
      providerAttempts: [
        {
          step: 1,
          attempt: 1,
          attemptId: 'attempt-1',
          status: 'completed',
          usage: { status: 'not-reported', reason: 'provider-omitted' },
        },
      ],
      toolCalls: [
        {
          step: 1,
          attemptId: 'attempt-1',
          callId: 'call-1',
          name: 'websearch',
          status: 'completed',
          artifactRefs: [],
          sourceIds: [],
        },
      ],
      sources: [],
      recall: [],
      timingBreakdown: { stages: [], totalMs: 0 },
      size: { traceBytes: 0, artifactBytes: 0, artifactByteRatio: 0 },
    }

    const seenQuestions: string[] = []
    const run = await runLocalBenchmark({
      runner: '/fake/runner',
      baseUrl: 'https://bench.example/v1',
      apiKey: 'temporary-secret',
      outputDirectory,
      datasetDirectory: directory,
      runDate: '2000-01-02',
      invokeRunner: async (invocation) => {
        seenQuestions.push(invocation.args.at(-1) ?? '')
        await mkdir(join(runnerTemp, 'run-store', 'run-1'), { recursive: true })
        await writeFile(
          traceOriginalPath,
          `${JSON.stringify({ seq: 0, turn: 1, time: 0, role: 'assistant', content: 'The answer is 42' })}\n`,
          'utf8',
        )
        await writeFile(h1TraceOriginalPath, JSON.stringify(runTrace), 'utf8')
        return {
          exitCode: 0,
          wallTimeMs: 123,
          stdout: `<hb_result>\n${JSON.stringify({
            answer: 'The answer is 42',
            outputs: [],
            trace: traceOriginalPath,
          })}\n</hb_result>\n`,
          stderr: 'temporary-secret diagnostic\n',
        }
      },
    })

    expect(seenQuestions).toEqual(['What is the answer?'])
    expect(run.results).toHaveLength(1)
    expect(run.results[0]).toMatchObject({
      caseId: 'bench-test-01',
      status: 'completed',
      exitCode: 0,
      wallTimeMs: 123,
      toolCalls: 1,
      providerAttempts: 1,
      tokenUsageStatus: 'reported',
      usage: { inputTokens: 30, outputTokens: 12, totalTokens: 42 },
      mechanical: { mechanicalPass: true },
      snapshotDriftRisk: true,
    })
    expect(run.summary).toMatchObject({
      total: 1,
      completed: 1,
      mechanicalPassed: 1,
      unknownTokenUsage: 0,
      medianWallTimeMs: 123,
      medianTotalTokens: 42,
      snapshotDriftRiskCases: 1,
    })

    const resultsText = await readFile(join(outputDirectory, 'results.jsonl'), 'utf8')
    const summaryText = await readFile(join(outputDirectory, 'summary.json'), 'utf8')
    const copiedTrace = await readFile(
      join(outputDirectory, 'traces', 'bench-test-01.jsonl'),
      'utf8',
    )
    const copiedH1Trace = await readFile(
      join(outputDirectory, 'h1-traces', 'bench-test-01.json'),
      'utf8',
    )
    expect(resultsText).toContain('bench-test-01')
    expect(summaryText).toContain('"completed": 1')
    expect(copiedTrace).toContain('"role":"assistant"')
    expect(copiedH1Trace).toContain('"runId": "run-1"')
    expect(`${resultsText}\n${summaryText}\n${copiedTrace}\n${copiedH1Trace}`).not.toContain(
      'temporary-secret',
    )
  })
})
