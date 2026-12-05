import { describe, it, expect, vi } from 'vitest'

import { AuthenticationError } from '@cryptflare/sdk'

// Mock chalk to passthrough for testing
vi.mock('chalk', () => ({
  default: {
    green: (s: string) => s,
    yellow: (s: string) => s,
    blue: (s: string) => s,
    red: (s: string) => s,
    dim: (s: string) => s,
    bold: (s: string) => s,
    cyan: (s: string) => s,
    hex: () => (s: string) => s,
  },
}))

describe('output helpers', () => {
  it('json outputs valid JSON', async () => {
    const spy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const { json } = await import('@/lib/output')

    json({ key: 'DATABASE_URL', version: 1 })

    expect(spy).toHaveBeenCalledOnce()
    const output = spy.mock.calls[0]?.[0]
    expect(JSON.parse(String(output))).toEqual({ key: 'DATABASE_URL', version: 1 })
    spy.mockRestore()
  })

  it('table outputs header and rows', async () => {
    const spy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const { table } = await import('@/lib/output')

    table([
      { name: 'My App', slug: 'my-app' },
      { name: 'Backend', slug: 'backend' },
    ])

    expect(spy.mock.calls.length).toBeGreaterThanOrEqual(3) // header + divider + 2 rows
    spy.mockRestore()
  })

  it('table shows "No results" for empty array', async () => {
    const spy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const { table } = await import('@/lib/output')

    table([])

    expect(spy.mock.calls[0]?.[0]).toContain('No results')
    spy.mockRestore()
  })

  it('handleError exits with EXIT_CODES.AUTH on AuthenticationError', async () => {
    const spy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
    const { handleError } = await import('@/lib/output')

    handleError(
      new AuthenticationError({
        message: 'Token expired',
        status: 401,
        code: 'AUTH_INVALID_TOKEN',
      }),
    )

    expect(spy).toHaveBeenCalled()
    expect(exitSpy).toHaveBeenNthCalledWith(1, 3)
    spy.mockRestore()
    exitSpy.mockRestore()
  })

  it('handleError exits with EXIT_CODES.NETWORK on ConnectionError', async () => {
    const spy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
    const { handleError } = await import('@/lib/output')
    const { ConnectionError } = await import('@cryptflare/sdk')

    handleError(new ConnectionError('ECONNREFUSED'))

    expect(exitSpy).toHaveBeenNthCalledWith(1, 4)
    spy.mockRestore()
    exitSpy.mockRestore()
  })

  it('table cuts the widest column to fit a narrow terminal, and nothing in a pipe', async () => {
    const lines: string[] = []
    const spy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      lines.push(String(chunk).trimEnd())
      return true
    })
    const { table } = await import('@/lib/output')
    const rows = [{ name: 'api', id: '001974e5-9436-4685-a4df-4e1e00559acd' }]
    const terminal = { isTTY: process.stdout.isTTY, columns: process.stdout.columns }

    Object.assign(process.stdout, { isTTY: true, columns: 24 })
    table(rows)
    expect(lines.every((line) => line.length <= 24)).toBe(true)
    expect(lines.at(-1)).toMatch(/^api {2,}001974e5/)

    lines.length = 0
    Object.assign(process.stdout, { isTTY: false })
    table(rows)
    expect(lines.at(-1)).toContain('001974e5-9436-4685-a4df-4e1e00559acd')

    Object.assign(process.stdout, terminal)
    spy.mockRestore()
  })

  it('handleError leads with the message, then the code, then the request id', async () => {
    const lines: string[] = []
    const spy = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      lines.push(String(chunk).trimEnd())
      return true
    })
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
    const { handleError } = await import('@/lib/output')
    const { NotFoundError } = await import('@cryptflare/sdk')

    handleError(
      new NotFoundError({
        message: 'Workspace not found',
        status: 404,
        code: 'RESOURCE_NOT_FOUND',
        requestId: 'req_1',
      }),
    )

    expect(lines[0]).toMatch(/Workspace not found \[RESOURCE_NOT_FOUND\]$/)
    expect(lines[1]).toContain('Request ID: req_1')
    spy.mockRestore()
    exitSpy.mockRestore()
  })

  it('next says what to run to a person, and nothing to a script', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const { next } = await import('@/lib/output')
    const isTTY = process.stderr.isTTY

    Object.assign(process.stderr, { isTTY: false })
    next([['cf init', 'Set defaults']])
    expect(err).not.toHaveBeenCalled()

    Object.assign(process.stderr, { isTTY: true })
    next([['cf init', 'Set defaults']])
    expect(err.mock.calls.map((call) => String(call[0])).join('')).toContain('cf init')

    Object.assign(process.stderr, { isTTY })
    err.mockRestore()
  })

  it('writes warn and info to stderr, not stdout', async () => {
    const out = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const { warn, info } = await import('@/lib/output')

    warn('careful')
    info('note')

    expect(out).not.toHaveBeenCalled()
    expect(err).toHaveBeenCalledTimes(2)
    out.mockRestore()
    err.mockRestore()
  })
})
