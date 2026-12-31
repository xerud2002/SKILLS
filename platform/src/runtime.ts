import { existsSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { UserError } from './errors.ts'

const platform = resolve(import.meta.dirname, '..')
const defaults = join(platform, 'var')
export const dashboard = join(platform, 'dist', 'client-v7')

function inside(parent: string, path: string) {
  const part = relative(parent, path)
  return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep)
}

export function privateDirectory(input: string) {
  const path = resolve(input)
  if (!isAbsolute(input) || /^[\\/]{2}/.test(input) || path === dirname(path) ||
      (inside(dirname(platform), path) && !inside(defaults, path))) {
    throw new UserError('Use an absolute private local directory under platform/var or outside this checkout.')
  }
  let parent = path
  while (!existsSync(parent) && dirname(parent) !== parent) parent = dirname(parent)
  if (relative(parent, realpathSync.native(parent))) throw new UserError('Do not use linked data directories.')
  return path
}

export function settings(env: NodeJS.ProcessEnv = process.env) {
  const port = Number(env.SITEFOLD_PORT ?? 4173)
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new UserError('Use a port from 1024 to 65535.')
  const origin = env.SITEFOLD_ORIGIN ?? `http://127.0.0.1:${port}`
  const external = URL.parse(origin)
  if (env.SITEFOLD_ORIGIN !== undefined || env.NODE_ENV === 'production') {
    if (!external || external.protocol !== 'https:' || external.origin !== origin) {
      throw new UserError('Set SITEFOLD_ORIGIN to the exact HTTPS proxy origin, without a path or trailing slash.')
    }
  }
  if (env.SITEFOLD_CRAWL_PROFILE !== undefined && env.SITEFOLD_CRAWL_PROFILE !== 'extended') {
    throw new UserError('Set SITEFOLD_CRAWL_PROFILE=extended or leave it unset.')
  }
  if (env.SITEFOLD_BROWSER !== undefined && !['chrome', 'msedge'].includes(env.SITEFOLD_BROWSER)) {
    throw new UserError('Choose chrome or msedge for SITEFOLD_BROWSER.')
  }
  if (Boolean(env.SITEFOLD_GOOGLE_CLIENT_ID) !== Boolean(env.SITEFOLD_GOOGLE_CLIENT_SECRET)) {
    throw new UserError('Set both Google OAuth client settings or neither.')
  }
  if (Boolean(env.SITEFOLD_BING_CLIENT_ID) !== Boolean(env.SITEFOLD_BING_CLIENT_SECRET)) {
    throw new UserError('Set both Bing Webmaster OAuth client settings or neither.')
  }
  if (env.SITEFOLD_OLLAMA_MODEL && (!/^[a-z0-9][\w.-]{0,79}(:[\w.-]{1,60})?$/i.test(env.SITEFOLD_OLLAMA_MODEL) ||
      /cloud/i.test(env.SITEFOLD_OLLAMA_MODEL) || external?.protocol === 'https:')) {
    throw new UserError('Use an installed offline model name[:tag] only in local mode, or unset SITEFOLD_OLLAMA_MODEL.')
  }
  const directory = privateDirectory(env.SITEFOLD_DATA_DIR ?? defaults)
  return { port, origin, directory, database: join(directory, 'sitefold.sqlite') }
}
