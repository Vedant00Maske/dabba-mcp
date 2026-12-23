// Providers (PLAN.md 12.1, D13): Gemini primary, Groq fallback; ids come from env.
import { google } from '@ai-sdk/google';
import { groq } from '@ai-sdk/groq';
import type { AppDeps, LlmModels } from '../deps.js';

export function fromSpec(spec: string) {
  const i = spec.indexOf(':');
  const provider = spec.slice(0, i);
  const id = spec.slice(i + 1);
  return { model: provider === 'google' ? google(id) : groq(id), name: spec };
}

let built: LlmModels | undefined;

export function models(deps: AppDeps): LlmModels {
  if (deps.llm) return deps.llm;
  built ??= {
    primary: fromSpec(deps.config.LLM_PRIMARY),
    fallback: fromSpec(deps.config.LLM_FALLBACK),
  };
  return built;
}
