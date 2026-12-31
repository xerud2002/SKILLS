import { z } from 'zod'
import { windowsReader } from './providerSettings.ts'
import type { WindowsReader } from './providerSettings.ts'

const key = z.string().regex(/^[A-Za-z0-9_-]{16,512}$/).optional()
const profile = z.strictObject({
  clientId: z.string().regex(/^[\w.-]+\.apps\.googleusercontent\.com$/).optional(),
  clientSecret: z.string().regex(/^[A-Za-z0-9_.-]{8,512}$/).optional(),
  pageSpeedKey: key, cruxKey: key,
}).refine(p => !!p.clientId === !!p.clientSecret && !!(p.clientId || p.pageSpeedKey || p.cruxKey))
export type GoogleSettings = z.infer<typeof profile>
export type ProfileReader = WindowsReader<GoogleSettings>

export function googleFlags(settings: GoogleSettings) {
  return {
    search: !!(settings.clientId && settings.clientSecret), pageSpeed: !!settings.pageSpeedKey, crux: !!settings.cruxKey,
  }
}

export function windowsProfile(port: number, env: NodeJS.ProcessEnv = process.env): ProfileReader | undefined {
  return windowsReader('google', port, profile, env)
}
