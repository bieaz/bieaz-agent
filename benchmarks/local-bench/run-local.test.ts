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

async function writeSingleCaseDataset(
  directory: string,
  id = 'budget-profile-case',
): Promise<{ readonly casesPath: string; readonly goldPath: string }> {
  const casesPath = join(directory, 'cases.jsonl')
  const goldPath = join(directory, 'gold.jsonl')
  await writeFile(
    casesPath,
    `${JSON.stringify({
      id,
      category: 'retrieval',
      difficulty: 'easy',
      language: 'en',
      as_of: null,
      probe_tags: [],
      question: 'Return the answer',
    })}\n`,
    'utf8',
  )
  await writeFile(
    goldPath,
    `${JSON.stringify({
      id,
      answer: '42',
      must_include_groups: [['42']],
      must_not_include: [],
    })}\n`,
    'utf8',
  )
  return { casesPath, goldPath }
}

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
      budget: { profile: 'balanced' },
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
          diagnostics: {
            recall: {
              stage: 'search',
              discoveredCount: 3,
              retainedCount: 2,
              recall: 0.6666666666666666,
              droppedReasons: {},
            },
          },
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
      env: {
        DEEPSEEK_MODEL: 'deepseek-chat',
        CRAWLER_AGENT_TEMPERATURE: '0',
        CRAWLER_AGENT_TOP_P: '0.85',
        CRAWLER_AGENT_SEED: '42',
      },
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
      searchToolCalls: 1,
      searchNonEmpty: true,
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
      searchToolCalls: 1,
      searchNonEmptyCases: 1,
      failureCategories: {
        ok: 1,
        'tool-timeout': 0,
        'max-steps': 0,
        'execution-error': 0,
        'output-error': 0,
        'answer-mismatch': 0,
        'format-error': 0,
      },
      unknownTokenUsage: 0,
      medianWallTimeMs: 123,
      medianTotalTokens: 42,
      snapshotDriftRiskCases: 1,
      sampling: {
        model: 'deepseek-chat',
        temperature: 0,
        topP: 0.85,
        seed: 42,
      },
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

  it('counts empty websearch calls and cases without search without marking them non-empty', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'local-bench-search-'))
    directories.push(directory)
    const casesPath = join(directory, 'cases.jsonl')
    const goldPath = join(directory, 'gold.jsonl')
    const outputDirectory = join(directory, 'output')
    const cases = [
      {
        id: 'empty-search',
        category: 'retrieval',
        difficulty: 'easy',
        language: 'en',
        as_of: null,
        probe_tags: [],
        question: 'empty search',
      },
      {
        id: 'no-search',
        category: 'retrieval',
        difficulty: 'easy',
        language: 'en',
        as_of: null,
        probe_tags: [],
        question: 'no search',
      },
    ]
    const gold = cases.map((item) => ({
      id: item.id,
      answer: '42',
      must_include_groups: [['42']],
      must_not_include: [],
    }))
    await writeFile(casesPath, `${cases.map((item) => JSON.stringify(item)).join('\n')}\n`, 'utf8')
    await writeFile(goldPath, `${gold.map((item) => JSON.stringify(item)).join('\n')}\n`, 'utf8')

    const run = await runLocalBenchmark({
      runner: '/fake/runner',
      baseUrl: 'https://bench.example/v1',
      apiKey: 'temporary-secret',
      outputDirectory,
      casesPath,
      goldPath,
      invokeRunner: async (invocation) => {
        const question = invocation.args.at(-1) ?? ''
        const traceOriginalPath = join(directory, `trace-${question.replaceAll(' ', '-')}.jsonl`)
        const toolCalls =
          question === 'empty search'
            ? [
                {
                  step: 1,
                  attemptId: 'attempt-1',
                  callId: 'call-1',
                  name: 'websearch',
                  status: 'completed',
                  artifactRefs: [],
                  sourceIds: [],
                  diagnostics: {
                    recall: {
                      stage: 'search',
                      discoveredCount: 0,
                      retainedCount: 0,
                      recall: 0,
                      droppedReasons: {},
                    },
                  },
                },
              ]
            : [{ step: 1, attemptId: 'attempt-1', callId: 'call-2', name: 'fetch_page' }]
        const runTrace = {
          status: 'completed',
          budget: { profile: 'balanced' },
          toolCalls,
          providerAttempts: [],
          usage: { status: 'not-reported', reason: 'provider-omitted' },
        }
        await writeFile(
          traceOriginalPath,
          `${JSON.stringify({ role: 'context', runTrace })}\n`,
          'utf8',
        )
        return {
          exitCode: 0,
          wallTimeMs: 10,
          stdout: `<hb_result>\n${JSON.stringify({
            answer: '42',
            outputs: [],
            trace: traceOriginalPath,
          })}\n</hb_result>\n`,
          stderr: '',
        }
      },
    })

    expect(run.results.map((result) => [result.searchToolCalls, result.searchNonEmpty])).toEqual([
      [1, false],
      [0, false],
    ])
    expect(run.summary).toMatchObject({
      total: 2,
      searchToolCalls: 1,
      searchNonEmptyCases: 0,
      failureCategories: {
        ok: 2,
        'tool-timeout': 0,
        'max-steps': 0,
        'execution-error': 0,
        'output-error': 0,
        'answer-mismatch': 0,
        'format-error': 0,
      },
    })
  })

  it('passes the selected profile to the runner and keeps summary, result, and trace aligned', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'local-bench-profile-'))
    directories.push(directory)
    const { casesPath, goldPath } = await writeSingleCaseDataset(directory)
    const outputDirectory = join(directory, 'output')
    const tracePath = join(directory, 'trace-profile.jsonl')
    let childProfile: string | undefined

    const run = await runLocalBenchmark({
      runner: '/fake/runner',
      baseUrl: 'https://bench.example/v1',
      apiKey: 'temporary-secret',
      outputDirectory,
      casesPath,
      goldPath,
      profile: 'high-recall',
      invokeRunner: async (invocation) => {
        childProfile = invocation.env.CRAWLER_AGENT_BUDGET_PROFILE
        await writeFile(
          tracePath,
          `${JSON.stringify({
            role: 'context',
            runTrace: {
              status: 'completed',
              budget: { profile: 'high-recall', limits: { maxSearches: 16 } },
              toolCalls: [],
              providerAttempts: [],
              usage: { status: 'not-reported', reason: 'provider-omitted' },
            },
          })}\n`,
          'utf8',
        )
        return {
          exitCode: 0,
          wallTimeMs: 10,
          stdout: `<hb_result>\n${JSON.stringify({
            answer: '42',
            outputs: [],
            trace: tracePath,
          })}\n</hb_result>\n`,
          stderr: '',
        }
      },
    })

    expect(childProfile).toBe('high-recall')
    expect(run.results[0]?.budgetProfile).toBe('high-recall')
    expect(run.summary).toMatchObject({
      profile: 'high-recall',
      budgetProfile: 'high-recall',
    })
  })

  it('fails instead of silently recording a mismatched trace budget profile', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'local-bench-profile-mismatch-'))
    directories.push(directory)
    const { casesPath, goldPath } = await writeSingleCaseDataset(directory, 'profile-mismatch')
    const tracePath = join(directory, 'trace-mismatch.jsonl')

    await expect(
      runLocalBenchmark({
        runner: '/fake/runner',
        baseUrl: 'https://bench.example/v1',
        apiKey: 'temporary-secret',
        outputDirectory: join(directory, 'output'),
        casesPath,
        goldPath,
        profile: 'high-recall',
        invokeRunner: async () => {
          await writeFile(
            tracePath,
            `${JSON.stringify({
              role: 'context',
              runTrace: {
                status: 'completed',
                budget: { profile: 'balanced', limits: { maxSearches: 8 } },
                toolCalls: [],
                providerAttempts: [],
                usage: { status: 'not-reported', reason: 'provider-omitted' },
              },
            })}\n`,
            'utf8',
          )
          return {
            exitCode: 0,
            wallTimeMs: 10,
            stdout: `<hb_result>\n${JSON.stringify({
              answer: '42',
              outputs: [],
              trace: tracePath,
            })}\n</hb_result>\n`,
            stderr: '',
          }
        },
      }),
    ).rejects.toThrow(/budget profile/i)
  })
})
