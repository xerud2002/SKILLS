import { execFile } from 'node:child_process'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { z } from 'zod'
import { UserError } from './errors.ts'

const checkout = resolve(import.meta.dirname, '..', '..')

export function privateJson(path: string, label: string): unknown {
  try {
    const part = relative(checkout, path)
    if (!isAbsolute(path) || /^[\\/]{2}/.test(path) || (!isAbsolute(part) && !part.startsWith('..' + sep)) ||
        relative(resolve(path), realpathSync.native(path))) throw new UserError(`Keep the ${label} outside this checkout on a private local drive.`)
    const file = lstatSync(path)
    if (!file.isFile() || file.nlink !== 1 || file.size > 65536 || (process.platform !== 'win32' && (file.mode & 0o077))) {
      throw new UserError(`Use an unlinked, owner-only ${label} of at most 64 KiB.`)
    }
    return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
  } catch (error) {
    if (error instanceof UserError) throw error
    throw new UserError(`Unable to read the private ${label}. Check its location, permissions and JSON format.`, 503)
  }
}

const run = promisify(execFile)
const unlock = `
  $ErrorActionPreference = 'Stop'
  $secret = ConvertTo-SecureString ([IO.File]::ReadAllText($env:SITEFOLD_PROFILE))
  try { [Console]::Out.Write([Net.NetworkCredential]::new('', $secret).Password) }
  finally { $secret.Dispose() }
`
const binding = z.looseObject({ port: z.int(), workspace: z.int(), instance: z.string().regex(/^[a-f0-9]{24}$/) })
export type WindowsReader<T> = (teamId: number, instance: string) => Promise<T | null>

export function windowsReader<T>(service: 'google' | 'dataforseo', port: number, settings: z.ZodType<T>,
  env: NodeJS.ProcessEnv): WindowsReader<T> | undefined {
  const { LOCALAPPDATA, SystemRoot } = env
  if (process.platform !== 'win32' || !LOCALAPPDATA || !/^[A-Za-z]:\\/.test(LOCALAPPDATA) || !SystemRoot) return
  const powershell = join(SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return async (teamId, instance) => {
    const folder = join(LOCALAPPDATA, 'Sitefold')
    const path = join(folder, `${service}-${port}-${teamId}-${instance}.dat`)
    const stat = await lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null
      throw new UserError('Cannot access the private Windows settings file.', 503)
    })
    if (!stat) return null
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 65536 || (await lstat(folder)).isSymbolicLink()) {
      throw new UserError('Use an unlinked Windows profile created by the Sitefold terminal helper.')
    }
    // Only the server receives the private pipe output. Never log the child error, stdout or stderr.
    try {
      const { stdout } = await run(powershell, ['-NoProfile', '-NonInteractive', '-Command', unlock], {
        windowsHide: true, timeout: 10_000, maxBuffer: 8192, env: { SystemRoot, SITEFOLD_PROFILE: path },
      })
      const { port: savedPort, workspace, instance: savedInstance, ...keys } = binding.parse(JSON.parse(stdout))
      if (savedPort !== port || workspace !== teamId || savedInstance !== instance) {
        throw new UserError('Profile does not match this instance.')
      }
      return settings.parse(keys)
    } catch (error) {
      if (error instanceof UserError) throw error
      throw new UserError('Cannot load this Windows profile. Use the same Windows account and run the setup command again.', 409)
    }
  }
}
