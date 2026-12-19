import OpenAI from 'openai';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_MODEL, type FixProposal, type Job, type RepoEdit, type Usage } from './types.ts';

export type ContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };
export type Msg = { role: 'system' | 'user' | 'assistant'; content: string | ContentPart[] };
/** Text of a message, ignoring attached images. */
export function msgText(m: Msg | undefined): string {
  if (!m) return '';
  return typeof m.content === 'string' ? m.content : m.content.map((p) => (p.type === 'text' ? p.text : '')).join('\n');
}
export type LlmResult = { text: string; model: string; tokensIn?: number; tokensOut?: number; cached?: boolean };
export type Llm = (messages: Msg[]) => Promise<LlmResult>;

/** Wrap an Llm and count calls and tokens per model (the run's cost receipt). */
export function metered(llm: Llm): { llm: Llm; usage: Usage } {
  const usage: Usage = { calls: 0, cachedCalls: 0, tokensIn: 0, tokensOut: 0, byModel: {} };
  return {
    usage,
    llm: async (messages) => {
      const res = await llm(messages);
      const key = res.model.replace(/ \(cached\)$/, '');
      const m = (usage.byModel[key] ??= { calls: 0, tokensIn: 0, tokensOut: 0 });
      if (res.cached) usage.cachedCalls++;
      else {
        usage.calls++;
        m.calls++;
        usage.tokensIn += res.tokensIn ?? 0;
        usage.tokensOut += res.tokensOut ?? 0;
        m.tokensIn += res.tokensIn ?? 0;
        m.tokensOut += res.tokensOut ?? 0;
      }
      return res;
    },
  };
}

export class ProposalError extends Error {}

export function fireworksLlm(opts: { model?: string; apiKey?: string } = {}): Llm {
  const model = opts.model ?? DEFAULT_MODEL;
  const apiKey = opts.apiKey ?? process.env.FIREWORKS_API_KEY;
  if (!apiKey) throw new Error('FIREWORKS_API_KEY is not set');
  const client = new OpenAI({
    baseURL: 'https://api.fireworks.ai/inference/v1',
    apiKey,
    maxRetries: 3,
    timeout: 60_000,
  });
  return async (messages) => {
    const res = await client.chat.completions.create({
      model,
      messages: messages as any,
      temperature: 0.2,
      max_tokens: 1500,
    });
    return {
      text: res.choices[0]?.message?.content ?? '',
      model: res.model,
      tokensIn: res.usage?.prompt_tokens ?? 0,
      tokensOut: res.usage?.completion_tokens ?? 0,
    };
  };
}

/**
 * Disk cache keyed by the exact messages. Re-runs (CI, measure) skip identical LLM calls;
 * the receipt keeps the original model with a "(cached)" suffix so it is never mistaken for a fresh call.
 */
export function cachedLlm(llm: Llm, dir: string): Llm {
  fs.mkdirSync(dir, { recursive: true });
  return async (messages) => {
    const key = createHash('sha256').update(JSON.stringify(messages)).digest('hex');
    const file = path.join(dir, `${key}.json`);
    try {
      const hit = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (typeof hit.text === 'string') return { text: hit.text, model: `${hit.model} (cached)`, cached: true };
    } catch {}
    const res = await llm(messages);
    fs.writeFileSync(file, JSON.stringify(res));
    return res;
  };
}

const COMMON_RULES = [
  'Return only a JSON object matching the requested type. No prose, no markdown fences.',
  'Keep all visible text exactly as it is.',
  'Never use aria-hidden, role="presentation" or role="none", element removal, or alt="" on meaningful images to silence the checker.',
  'Never add scripts or inline event handlers.',
  "If the fix needs knowledge you don't have (for example, what a meaningful photo depicts), set needs_human_reason to a short explanation instead of guessing.",
];

function feedbackBlock(feedback: string[]): string {
  if (!feedback.length) return '';
  return `\nPrevious attempts were rejected because:\n${feedback.map((f) => `- ${f}`).join('\n')}\n`;
}

function jobBlock(job: Job, context: string, feedback: string[]): string {
  const n = job.nodes[0];
  const nodesList = job.nodes
    .map((node, i) => `- Node ${i + 1}: target ${node.target}\n  html: ${node.html}`)
    .join('\n');
  return [
    `Rule: ${job.ruleId}`,
    `Description: ${n.description}`,
    `Impact: ${n.impact}`,
    `Failure summary: ${n.failureSummary}`,
    `Element HTML: ${n.html}`,
    `Matching nodes:\n${nodesList}`,
    `Context:\n${context}`,
    feedbackBlock(feedback),
  ].join('\n');
}

export function buildFixMessages(job: Job, context: string, feedback: string[], image?: string): Msg[] {
  const system = [
    'You are an accessibility engineer fixing one axe-core violation on a web page.',
    'Respond with a JSON object with exactly these fields:',
    '{ "replacement_html": string, "explanation": string, "confidence": "high" | "low", "needs_human_reason": string | null }',
    'replacement_html must be the full replacement for the reported element\'s outerHTML (for <html>, include the opening tag with the needed attributes).',
    ...COMMON_RULES,
  ];
  if (job.ruleId === 'image-alt') {
    system.push(
      'For image-alt, write concise alt text from the filename, captions, and nearby text. If the image is purely decorative and its purpose is clear from context, alt="" may be correct; otherwise describe what it conveys.',
    );
  }
  return withImage(system, jobBlock(job, context, feedback), image);
}

function withImage(system: string[], text: string, image?: string): Msg[] {
  if (!image) {
    return [
      { role: 'system', content: system.join('\n') },
      { role: 'user', content: text },
    ];
  }
  return [
    {
      role: 'system',
      content: [
        ...system,
        'A screenshot of the element is attached. Use what you see in it to write the text alternative; only ask for a human if the image is still ambiguous.',
      ].join('\n'),
    },
    {
      role: 'user',
      content: [
        { type: 'text', text },
        { type: 'image_url', image_url: { url: image } },
      ],
    },
  ];
}

export function buildRepoMessages(job: Job, file: string, fileText: string, feedback: string[], hint?: string, image?: string): Msg[] {
  const system = [
    'You are an accessibility engineer fixing one axe-core violation by editing a static HTML source file.',
    'Respond with a JSON object with exactly these fields:',
    '{ "file": string, "search": string, "replace": string, "explanation": string, "confidence": "high" | "low", "needs_human_reason": string | null }',
    `file must be "${file}". search must occur exactly once in the file and is replaced verbatim by replace.`,
    ...COMMON_RULES,
  ];
  if (job.ruleId === 'image-alt') {
    system.push(
      'For image-alt, write concise alt text from the filename, captions, and nearby text. If the image is purely decorative and its purpose is clear from context, alt="" may be correct; otherwise describe what it conveys.',
    );
  }
  const user = [
    `File: ${file}`,
    jobBlock(job, '', feedback),
    hint ? `Hint: ${hint}` : '',
    `File content:\n${fileText}`,
  ]
    .filter(Boolean)
    .join('\n');
  return withImage(system, user, image);
}

function extractJson(text: string): any {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new ProposalError('no JSON object found');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch (e) {
    throw new ProposalError(`invalid JSON: ${(e as Error).message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ProposalError('response is not a JSON object');
  }
  return parsed;
}

function parseConfidence(v: unknown): 'high' | 'low' {
  if (v === 'high' || v === 'low') return v;
  throw new ProposalError(`bad confidence: ${JSON.stringify(v)}`);
}

function parseNeedsHuman(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v === 'string') return v.trim() === '' ? null : v;
  throw new ProposalError('needs_human_reason must be a string or null');
}

function parseExplanation(v: unknown): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string') return v;
  throw new ProposalError('explanation must be a string');
}

export function parseProposal(text: string): FixProposal {
  const o = extractJson(text);
  if (typeof o.replacement_html !== 'string') throw new ProposalError('missing replacement_html');
  const explanation = parseExplanation(o.explanation);
  const confidence = parseConfidence(o.confidence);
  const needs_human_reason = parseNeedsHuman(o.needs_human_reason);
  if (o.replacement_html.trim() === '' && !needs_human_reason) {
    throw new ProposalError('replacement_html is empty and needs_human_reason is not set');
  }
  return { replacement_html: o.replacement_html, explanation, confidence, needs_human_reason };
}

export function parseRepoEdit(text: string): RepoEdit {
  const o = extractJson(text);
  for (const field of ['file', 'search', 'replace'] as const) {
    if (typeof o[field] !== 'string') throw new ProposalError(`missing ${field}`);
  }
  const explanation = parseExplanation(o.explanation);
  const confidence = parseConfidence(o.confidence);
  const needs_human_reason = parseNeedsHuman(o.needs_human_reason);
  if (o.search === '' && !needs_human_reason) {
    throw new ProposalError('search is empty');
  }
  return {
    file: o.file,
    search: o.search,
    replace: o.replace,
    explanation,
    confidence,
    needs_human_reason,
  };
}
