import { lookup } from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib'
import ipaddr from 'ipaddr.js'
import { isExample } from './contracts.ts'
import { UserError } from './errors.ts'

export const agent = 'SitefoldBot'
const maxBytes = 2 * 1024 * 1024
export type ResponseData = {
  status: number; headers: http.IncomingHttpHeaders; body: string; ttfbMs: number | null
  bytes?: Buffer
}
export type Transport = (url: URL) => Promise<ResponseData>

export function startUrl(text: string): URL {
  const input = text.trim()
  const url = URL.parse(input.includes('://') ? input : `https://${input}`)
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.port || /[\\?\s#@]/.test(input) || url.href.length > 2048) {
    throw new UserError('Enter a public HTTP or HTTPS address without credentials, port, query or fragment.')
  }
  if (isExample(url.href)) return url
  const host = url.hostname
  if (!host.includes('.') || host.endsWith('.') || ipaddr.isValid(host) ||
      /(?:^|\.)(?:local|localhost|internal|lan|test|home|arpa|onion|invalid|example)$/.test(host) ||
      !host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
    throw new UserError('Use a public DNS hostname. Local, IP and private targets are not supported.')
  }
  return url
}

export function publicAddress(address: string) {
  const ip = ipaddr.parse(address)
  return ip.range() === 'unicast' &&
    (ip.kind() === 'ipv4' || ip.match(ipaddr.parse('2000::'), 3))
}

// Resolve once per connection. The socket uses that checked answer, not a second DNS lookup.
const checkedLookup: NonNullable<http.RequestOptions['lookup']> = (hostname, _options, callback) => {
  lookup(hostname, { all: true }, (error, addresses) => {
    if (error) return callback(new UserError('The website hostname did not resolve.'), '', 0)
    const address = addresses.find(a => a.family === 4) ?? addresses[0]
    if (!address || addresses.some(a => !publicAddress(a.address))) {
      return callback(new UserError('DNS returned a non-public address. Collection stopped.'), '', 0)
    }
    callback(null, address.address, address.family)
  })
}

async function readResponse(response: http.IncomingMessage, started: number): Promise<ResponseData> {
  const ttfbMs = Math.round(performance.now() - started)
  const { headers, statusCode } = response
  if (!statusCode) throw new UserError('No HTTP status received.')
  if (statusCode !== 200) {
    response.destroy()
    return { status: statusCode, headers, body: '', ttfbMs }
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of response) {
    size += chunk.length
    if (size > maxBytes) throw new UserError('Response exceeded the 2 MiB limit.')
    chunks.push(chunk)
  }
  let data: Buffer = Buffer.concat(chunks)
  const options = { maxOutputLength: maxBytes }
  switch (headers['content-encoding']?.toLowerCase()) {
    case 'gzip': data = gunzipSync(data, options); break
    case 'br': data = brotliDecompressSync(data, options); break
    case 'deflate': data = inflateSync(data, options); break
    case undefined: case 'identity': break
    default: throw new UserError('Unsupported response encoding.')
  }
  const charset = /charset=["']?([\w-]+)/i.exec(headers['content-type'] ?? '')?.[1] ?? 'utf-8'
  return { status: statusCode, headers, body: new TextDecoder(charset).decode(data), bytes: data, ttfbMs }
}

export const publicGet: Transport = async url => {
  const validated = startUrl(url.href)
  if (isExample(validated.href)) throw new UserError('The example cannot make network requests.')
  const started = performance.now()
  const client = validated.protocol === 'https:' ? https : http
  const options = {
    agent: false as const, lookup: checkedLookup, autoSelectFamily: false, signal: AbortSignal.timeout(12_000),
    headers: { 'User-Agent': `${agent}/1.0 (authorized site review)`, 'Accept-Encoding': 'identity' },
  }
  return new Promise((resolve, reject) => {
    const req = client.get(validated, options, response => readResponse(response, started).then(resolve, reject))
    req.on('error', reject)
  })
}
