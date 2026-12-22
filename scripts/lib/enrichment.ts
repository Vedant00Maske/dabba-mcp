// Committed, reviewed enrichment inputs (data/enrichment). The redirect map is curated by hand (Appendix F).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { SnapshotRedirect } from '@twiggy/shared';
import { REPO_ROOT } from './raw.js';

const RedirectFileSchema = z
  .object({
    version: z.string(),
    note: z.string().optional(),
    redirects: z.array(
      z
        .object({
          term: z.string().regex(/^[a-z ]{2,40}$/),
          synonyms: z.array(z.string().regex(/^[a-z ]{2,40}$/)),
          kind: z.enum(['nearest', 'category', 'unsupported']),
          target_family_ids: z.array(z.string()),
          message: z.string().min(1).max(200),
        })
        .strict(),
    ),
  })
  .strict();

export function loadRedirects(): SnapshotRedirect[] {
  const raw = JSON.parse(
    readFileSync(join(REPO_ROOT, 'data/enrichment/redirects.v1.json'), 'utf8'),
  );
  const res = RedirectFileSchema.safeParse(raw);
  if (!res.success) throw new Error(`redirects.v1.json: ${z.prettifyError(res.error)}`);
  return res.data.redirects
    .map((r) => ({
      term: r.term,
      synonyms: r.synonyms,
      kind: r.kind,
      targetFamilyIds: r.target_family_ids,
      message: r.message,
    }))
    .sort((a, b) => (a.term < b.term ? -1 : 1));
}

/** Problems with redirect targets or duplicate terms (empty = valid). */
export function checkRedirects(redirects: SnapshotRedirect[], familyIds: Set<string>): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const r of redirects) {
    for (const t of [r.term, ...r.synonyms]) {
      if (seen.has(t)) errors.push(`redirect term "${t}" appears twice`);
      seen.add(t);
    }
    for (const f of r.targetFamilyIds)
      if (!familyIds.has(f)) errors.push(`redirect "${r.term}" → unknown family ${f}`);
    if (r.kind === 'unsupported' && r.targetFamilyIds.length)
      errors.push(`unsupported redirect "${r.term}" must not suggest dishes`);
  }
  return errors;
}
