import { describe, expect, it } from 'vitest'
import { parseRunnerArgs, RunnerArgumentError } from '../src/args.js'

describe('Runner CLI arguments', () => {
  it('parses the fixed Runner argument order and preserves the prompt exactly', () => {
    const prompt = '  first line\nsecond line with "quotes" and trailing space  '

    const args = parseRunnerArgs([
      '--baseurl',
      'https://bench.example/model/v1',
      '--key',
      'temporary-secret',
      'prompt',
      prompt,
    ])

    expect(args).toEqual({
      baseUrl: 'https://bench.example/model/v1',
      apiKey: 'temporary-secret',
      prompt,
    })
  })

  it('rejects a reordered argument sequence', () => {
    expect(() =>
      parseRunnerArgs([
        '--key',
        'temporary-secret',
        '--baseurl',
        'https://bench.example/model/v1',
        'prompt',
        'question',
      ]),
    ).toThrow(RunnerArgumentError)
  })

  it('rejects missing and extra arguments', () => {
    expect(() => parseRunnerArgs(['--baseurl', 'https://bench.example/model/v1'])).toThrow(
      RunnerArgumentError,
    )
    expect(() =>
      parseRunnerArgs([
        '--baseurl',
        'https://bench.example/model/v1',
        '--key',
        'temporary-secret',
        'prompt',
        'question',
        'extra',
      ]),
    ).toThrow(RunnerArgumentError)
  })

  it('rejects empty credentials and invalid base URLs', () => {
    expect(() =>
      parseRunnerArgs(['--baseurl', 'https://bench.example/model/v1', '--key', '', 'prompt', 'q']),
    ).toThrow(RunnerArgumentError)
    expect(() =>
      parseRunnerArgs(['--baseurl', 'not-a-url', '--key', 'secret', 'prompt', 'q']),
    ).toThrow(RunnerArgumentError)
  })
})
