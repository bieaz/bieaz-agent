import { describe, expect, it } from 'vitest'
import { formatRunnerResult, parseRunnerResult } from '../src/protocol.js'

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

  it('classifies malformed runner output as output_error and parses valid blocks', () => {
    expect(parseRunnerResult('log only')).toMatchObject({
      errorCategory: 'output_error',
    })
    expect(parseRunnerResult('<hb_result>{"answer":"42"}</hb_result>')).toMatchObject({
      answer: '42',
    })
    expect(
      parseRunnerResult(
        '<hb_result>{"answer":"42","outputs":[{"path":"answer.txt","content":"求和结果"}],"trace":"/tmp/run/trace.jsonl"}</hb_result>',
      ),
    ).toMatchObject({
      answer: '42',
      outputs: [{ path: 'answer.txt', content: '求和结果' }],
      trace: '/tmp/run/trace.jsonl',
    })
  })

  it('rejects invalid result shapes and multiple blocks as output_error', () => {
    expect(parseRunnerResult('<hb_result>{"answer":42}</hb_result>')).toMatchObject({
      errorCategory: 'output_error',
    })
    expect(
      parseRunnerResult(
        '<hb_result>{"answer":"42"}</hb_result><hb_result>{"answer":"43"}</hb_result>',
      ),
    ).toMatchObject({
      errorCategory: 'output_error',
    })
    expect(
      parseRunnerResult('prefix log\n<hb_result>{"answer":"42"}</hb_result>\nsuffix log'),
    ).toMatchObject({ answer: '42' })
    expect(parseRunnerResult('<hb_result>{"answer":"42"}')).toMatchObject({
      errorCategory: 'output_error',
    })
    expect(parseRunnerResult('<hb_result>log {"answer":"42"}</hb_result>')).toMatchObject({
      errorCategory: 'output_error',
    })
  })

  it('escapes embedded protocol markers so the result block remains unique', () => {
    const stdout = formatRunnerResult({
      answer: 'contains <hb_result> and </hb_result>',
      outputs: [],
      trace: '/tmp/trace.jsonl',
    })

    expect(stdout.match(/<hb_result>/g)).toHaveLength(1)
    expect(stdout.match(/<\/hb_result>/g)).toHaveLength(1)
    expect(parseRunnerResult(stdout)).toMatchObject({
      answer: 'contains <hb_result> and </hb_result>',
    })
  })
})
