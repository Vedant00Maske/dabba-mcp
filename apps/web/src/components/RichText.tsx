// Minimal, safe markdown: paragraphs, "-"/"*" bullets, **bold**, and [[D0123]] reference chips.
// Builds React elements only (never HTML strings), so model text can't inject markup.
import { Fragment, type ReactNode } from 'react';
import type { Ref } from '../lib/types';
import { RefChip } from './RefChip';

function inline(
  text: string,
  refs: Record<string, Ref>,
  onAdd?: (dishId: string) => void,
): ReactNode[] {
  return text.split(/(\[\[(?:D\d{4}|R\d{3})\]\]|\*\*[^*]+\*\*)/g).map((part, i) => {
    const tok = /^\[\[(D\d{4}|R\d{3})\]\]$/.exec(part);
    if (tok) return refs[tok[1]!] ? <RefChip key={i} r={refs[tok[1]!]!} onAdd={onAdd} /> : null;
    if (/^\*\*[^*]+\*\*$/.test(part))
      return (
        <strong key={i} className="font-medium text-fg">
          {part.slice(2, -2)}
        </strong>
      );
    return <Fragment key={i}>{part}</Fragment>;
  });
}

export function RichText({
  text,
  refs,
  onAdd,
}: {
  text: string;
  refs: Record<string, Ref>;
  onAdd?: (dishId: string) => void;
}) {
  const blocks: ReactNode[] = [];
  let list: ReactNode[] = [];
  const flush = () => {
    if (list.length)
      blocks.push(
        <ul key={blocks.length} className="my-1 list-disc space-y-1 pl-5">
          {list}
        </ul>,
      );
    list = [];
  };
  for (const line of text.split('\n')) {
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    if (bullet) list.push(<li key={list.length}>{inline(bullet[1]!, refs, onAdd)}</li>);
    else {
      flush();
      if (line.trim())
        blocks.push(
          <p key={blocks.length} className="my-1">
            {inline(line, refs, onAdd)}
          </p>,
        );
    }
  }
  flush();
  return <div className="leading-relaxed text-fg-2">{blocks}</div>;
}
