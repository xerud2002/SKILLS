import { z } from 'zod'
import type { AssistantFocus, Audit, Suggestion } from './contracts.ts'
import { messageOf, UserError } from './errors.ts'
import { actionPlan } from './insights.ts'

const localApi = 'http://127.0.0.1:11434/api'
const listing = z.object({
  models: z.array(z.object({
    name: z.string().min(1), remote_model: z.string().optional(), remote_host: z.string().optional(),
  })),
})
const rules = new Set([
  'robots', 'incomplete', 'response', 'redirect', 'slow-response', 'duplicate-title', 'target_conflict',
  'target_loop', 'target_chain', 'sitemap_conflict', 'https_downgrade', 'json-ld', 'schema-profile',
  'canonical-missing', 'canonical-other', 'noindex', 'title', 'description', 'h1', 'heading-skip', 'language',
  'html-wcag/h37', 'html-wcag/h30', 'html-input-missing-label', 'html-hidden-focusable', 'html-empty-heading',
  'html-text-content', 'field-LCP (ms)', 'field-INP (ms)', 'field-CLS',
  'viewport', 'zoom', 'image-size', 'sync-script', 'share-tags', 'article-links', 'dead-link',
])
const text = z.string().trim().min(8).max(360).regex(/^[^\x00-\x1f<>]+$/)
const output = z.strictObject({
  suggestions: z.array(z.strictObject({ code: z.string(), action: text, verify: text })).min(1).max(3),
})

async function readJson(response: Response): Promise<unknown> {
  if (!response.ok) {
    await response.body?.cancel()
    throw new UserError(`Local model returned HTTP ${response.status}. Check that the configured model is installed.`, 502)
  }
  if (!response.body) throw new UserError('The local model service returned an empty response.', 502)
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > 32_768) {
      await reader.cancel()
      throw new UserError('Local model response exceeded 32 KiB.', 502)
    }
    chunks.push(value)
  }
  return JSON.parse(Buffer.concat(chunks).toString())
}

export async function checkLocalModel(model: string, request = fetch) {
  const tagged = (name: string) => name.includes(':') ? name : `${name}:latest`
  try {
    const response = await request(`${localApi}/tags`, {
      method: 'GET', signal: AbortSignal.timeout(5_000), redirect: 'error',
    })
    const { models } = listing.parse(await readJson(response))
    const matches = models.filter(entry => tagged(entry.name) === tagged(model))
    if (!matches.length) throw new UserError('Model not listed. Check the installed name and tag, then restart Sitefold.', 409)
    if (matches.some(entry => entry.remote_model || entry.remote_host)) {
      throw new UserError('The configured model refers to a remote service. Select an offline model instead.', 409)
    }
  } catch (error) {
    if (error instanceof UserError) throw error
    throw new UserError(messageOf(error, 'Could not read the model list. Check the local service and its /api/tags support.'), 502)
  }
}

const instructions = {
  explain: 'Explain why this issue matters and how to confirm its impact.',
  implement: 'Propose a minimal change on staging and a rollback trigger.',
  verify: 'Propose an acceptance check and a negative control for this rule.',
  prioritize: 'Explain what to investigate first for this rule and what could change its priority.',
}

export async function recommend(audit: Audit, model: string, request = fetch, focus?: AssistantFocus): Promise<Suggestion[]> {
  const summary = actionPlan(audit).filter(item => rules.has(item.code) && (!focus || item.code === focus.code)).slice(0, 8)
    .map(({ code, severity, count }) => ({ code, severity, count }))
  if (!summary.length) throw new UserError('No supported source findings for local AI review.')
  try {
    const response = await request(`${localApi}/generate`, {
      method: 'POST', signal: AbortSignal.timeout(60_000), redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model, stream: false, format: z.toJSONSchema(output), options: { temperature: 0, num_predict: 700 },
        system: 'Suggest practical website fixes and a retest for up to three different observed rule codes. ' +
          'Copy each code exactly. Count is affected URLs. Confirm owner intent before changing indexing. ' +
          'No code, links, invented evidence, traffic estimates or promises. Use short plain English.' +
          (focus ? ` ${instructions[focus.mode]}` : ''),
        prompt: JSON.stringify(summary),
      }),
    })
    const envelope = z.object({ done: z.literal(true), response: z.string() }).parse(await readJson(response))
    const ideas = output.parse(JSON.parse(envelope.response)).suggestions
    if (new Set(ideas.map(i => i.code)).size !== ideas.length || ideas.some(i => !summary.some(s => s.code === i.code))) {
      throw new UserError('Local AI returned duplicate or unrecognized rule references. Draft discarded.', 502)
    }
    return ideas
  } catch (error) {
    if (error instanceof UserError) throw error
    throw new UserError(messageOf(error, 'Local AI unavailable or invalid response. The original action plan is unchanged.'), 502)
  }
}
