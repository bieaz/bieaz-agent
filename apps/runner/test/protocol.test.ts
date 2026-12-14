import { describe, expect, it } from 'vitest'
import { formatRunnerResult } from '../src/protocol.js'

describe('Runner result protocol', () => {
  it('emits exactly one parseable hb_result block with only the required fields', () => {
    const stdout = formatRunnerResult({
      answer: '42',
      outputs: [],
      trace: '/tmp/math_trace.jsonl',
    })

    expect(stdout.match(/<hb_result>/g)).toHaveLength(1)
    expect(stdout.match(/<\/hb_result>/g)).toHaveLength(1)
    const body = stdout.slice(
      stdout.indexOf('<hb_result>') + '<hb_result>'.length,
      stdout.indexOf('</hb_result>'),
    )
    expect(JSON.parse(body)).toEqual({
      answer: '42',
      outputs: [],
      trace: '/tmp/math_trace.jsonl',
    })
  })
})
