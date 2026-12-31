import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { UserError } from './errors.ts'
import { checkTrafficEnd, fileSources, readCounts, validTimeZone } from './traffic.ts'
import type { TrafficReport } from './traffic.ts'

export const period = { end: z.iso.date(), days: z.union([z.literal(7), z.literal(28)]) }
export const trafficRead = { ...period, compare: z.boolean(), authorized: z.literal(true) }
export const zone = z.string().refine(validTimeZone)

const importSchema = z.strictObject({
  ...trafficRead, source: z.enum(fileSources), timeZone: zone, csv: z.string().min(1).max(8192),
})

export function importTraffic(body: unknown, host: string): TrafficReport {
  const parsed = importSchema.safeParse(body)
  if (!parsed.success) throw new UserError('Use a supported source, IANA time zone, period and authorized aggregate CSV.')
  const { source, csv, timeZone, ...options } = parsed.data
  checkTrafficEnd(options.end)
  return {
    provider: source, host, timeZone, ...readCounts(csv, false, options),
    warnings: ['Site, dates, source and definitions were supplied by the owner, not verified by the provider.'],
  }
}

export function pendingGrants<T extends { teamId: number }>() {
  const pending = new Map<string, { state: string; expires: number; flow: T }>()
  return {
    discard(session: string) { pending.delete(session) },
    matches(session: string, state: unknown) {
      return typeof state === 'string' && pending.get(session)?.state === state
    },
    reset(teamId: number) {
      for (const [key, entry] of pending) if (entry.flow.teamId === teamId) pending.delete(key)
    },
    issue(session: string, flow: T) {
      const state = randomBytes(32).toString('hex')
      pending.set(session, { state, expires: Date.now() + 600_000, flow })
      setTimeout(() => {
        if (pending.get(session)?.state === state) pending.delete(session)
      }, 600_000).unref()
      return state
    },
    take(session: string, state: unknown) {
      const entry = pending.get(session)
      if (!entry || entry.state !== state || entry.expires <= Date.now()) {
        throw new UserError('Authorization expired or did not match this session. Start again.')
      }
      pending.delete(session)
      return entry.flow
    },
  }
}

export async function providerJson(response: Response, service: string, limit: number): Promise<unknown> {
  if (!response.ok) {
    throw new UserError(`${service} returned HTTP ${response.status}. Check access, enabled APIs, dates and quota.`)
  }
  if (!response.body) throw new UserError(`${service} returned no report.`)
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > limit) throw new UserError(`${service} response exceeded the reporting limit.`)
    chunks.push(chunk)
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof TypeError) throw new UserError(`${service} returned invalid JSON.`)
    throw error
  }
}
