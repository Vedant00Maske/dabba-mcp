// Scripted language models for Genie tests: each doStream call plays the next step. No tokens spent.
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import type { LlmModels } from '../../apps/server/src/deps.js';

export type Step =
  | { text: string; calls?: undefined }
  | { calls: Array<{ name: string; input?: Record<string, unknown> }>; text?: string }
  | { fail: true };

const usage = {
  inputTokens: { total: 100, noCache: 100, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 20, text: 20, reasoning: undefined },
};

export function scripted(name: string, steps: Step[], corrections: string[] = []) {
  const queue = [...steps];
  const fixes = [...corrections];
  let n = 0;
  const model = new MockLanguageModelV4({
    provider: name.split(':')[0],
    modelId: name,
    doStream: async () => {
      const step = queue.shift() ?? { text: '(script finished)' };
      if ('fail' in step) throw Object.assign(new Error('provider down'), { statusCode: 503 });
      const chunks: unknown[] = [];
      if (step.text) {
        chunks.push({ type: 'text-start', id: 't' });
        // Split mid-token to exercise the reference-token buffer.
        for (const piece of step.text.match(/.{1,5}/gs) ?? [])
          chunks.push({ type: 'text-delta', id: 't', delta: piece });
        chunks.push({ type: 'text-end', id: 't' });
      }
      for (const c of step.calls ?? [])
        chunks.push({
          type: 'tool-call',
          toolCallId: `c${++n}`,
          toolName: c.name,
          input: JSON.stringify(c.input ?? {}),
        });
      chunks.push({
        type: 'finish',
        finishReason: { unified: step.calls?.length ? 'tool-calls' : 'stop', raw: undefined },
        usage,
      });
      return { stream: simulateReadableStream({ chunks: chunks as never[] }) };
    },
    doGenerate: async () => ({
      content: [{ type: 'text', text: fixes.shift() ?? '' }],
      finishReason: { unified: 'stop', raw: undefined },
      usage,
      warnings: [],
    }),
  });
  return {
    model,
    name,
    remaining: () => queue.length,
    streamCalls: () => model.doStreamCalls.length,
  };
}

export function llm(
  primary: ReturnType<typeof scripted>,
  fallback = scripted('groq:test', []),
): LlmModels {
  return { primary, fallback };
}

export type SseEvent = { event: string; data: Record<string, unknown> };

export function parseSse(body: string): SseEvent[] {
  return body
    .split('\n\n')
    .filter((b) => b.startsWith('event: '))
    .map((b) => {
      const [e, d] = b.split('\n');
      return { event: e!.slice(7), data: JSON.parse(d!.slice(6)) };
    });
}
