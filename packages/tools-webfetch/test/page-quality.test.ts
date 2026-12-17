import { describe, expect, it } from 'vitest'
import { classifyPageQuality } from '../src/page-quality.js'

describe('page quality classification', () => {
  it('classifies a normal article as ok without script or style false positives', () => {
    const html = `
      <!doctype html>
      <html>
        <head>
          <title>How search works</title>
          <script>window.__message = 'Access denied: verify you are human captcha!'</script>
          <style>.captcha { display: block }</style>
        </head>
        <body>
          <article>
            <h1>How search works</h1>
            <p>This article explains ranking, evidence, and source comparison.</p>
            <p>The word captcha appears in this guide only as an example.</p>
          </article>
        </body>
      </html>
    `

    expect(classifyPageQuality({ html, status: 200 })).toMatchObject({
      status: 'ok',
    })
  })

  it('classifies a captcha form as captcha', () => {
    const html = `
      <html>
        <head><title>Security check</title></head>
        <body>
          <form action="/challenge">
            <input name="captcha" placeholder="Enter captcha" />
            <button type="submit">Continue</button>
          </form>
        </body>
      </html>
    `

    expect(classifyPageQuality({ html, status: 200 })).toMatchObject({
      status: 'captcha',
      reason: expect.any(String),
    })
  })

  it('classifies an access denied human verification page as anti-bot', () => {
    const html = `
      <html>
        <head><title>Access denied</title></head>
        <body>
          <h1>Access denied</h1>
          <p>Verify you are human to continue.</p>
        </body>
      </html>
    `

    expect(classifyPageQuality({ html, status: 200 })).toMatchObject({
      status: 'anti-bot',
      reason: expect.any(String),
    })
  })

  it('classifies a short password login page as login-required', () => {
    const html = `
      <html>
        <head><title>Sign in</title></head>
        <body>
          <form action="/login">
            <input name="email" type="email" />
            <input name="password" type="password" />
            <button type="submit">Log in</button>
          </form>
          <p>Sign in to continue.</p>
        </body>
      </html>
    `

    expect(classifyPageQuality({ html, status: 200 })).toMatchObject({
      status: 'login-required',
      reason: expect.any(String),
    })
  })

  it('does not misclassify an article that discusses captcha', () => {
    const html = `
      <html>
        <head><title>CAPTCHA implementation tutorial</title></head>
        <body>
          <article>
            <h1>How to implement a CAPTCHA</h1>
            <p>CAPTCHA challenges are designed to separate humans from automated clients.</p>
            <p>This tutorial covers labels, accessibility, server validation, and rate limits.</p>
            <p>Use a challenge only where abuse is likely and always provide an accessible fallback.</p>
          </article>
        </body>
      </html>
    `

    expect(classifyPageQuality({ html, status: 200 }).status).toBe('ok')
  })

  it('classifies non-success HTTP statuses as http-error before body analysis', () => {
    const html = '<article><h1>Missing</h1><p>The requested page was not found.</p></article>'

    expect(classifyPageQuality({ html, status: 404 })).toMatchObject({
      status: 'http-error',
      reason: expect.any(String),
    })
  })

  it('classifies an empty body as empty', () => {
    expect(classifyPageQuality({ html: '', status: 200 })).toMatchObject({
      status: 'empty',
      reason: expect.any(String),
    })
    expect(
      classifyPageQuality({
        html: '<html><head><style>body { color: red }</style></head><body>   </body></html>',
        status: 200,
      }),
    ).toMatchObject({ status: 'empty' })
  })
})
