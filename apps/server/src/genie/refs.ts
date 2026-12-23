// Reference tokens (PLAN.md 12.10 layer 4): the model writes [[D0123]] / [[R001]]; the server turns each
// complete token into a ref event filled from data. Splits across stream deltas are buffered.

export type RefPiece = { type: 'text'; text: string } | { type: 'ref'; id: string };

const TOKEN = /^\[\[(D\d{4}|R\d{3})\]\]/;

export class RefStream {
  private buf = '';

  push(delta: string): RefPiece[] {
    this.buf += delta;
    return this.drain(false);
  }

  flush(): RefPiece[] {
    return this.drain(true);
  }

  private drain(final: boolean): RefPiece[] {
    const out: RefPiece[] = [];
    const text = (s: string) => {
      if (!s) return;
      const last = out.at(-1);
      if (last?.type === 'text') last.text += s;
      else out.push({ type: 'text', text: s });
    };
    while (this.buf) {
      const i = this.buf.indexOf('[');
      if (i < 0) {
        text(this.buf);
        this.buf = '';
        break;
      }
      text(this.buf.slice(0, i));
      this.buf = this.buf.slice(i);
      const m = TOKEN.exec(this.buf);
      if (m) {
        out.push({ type: 'ref', id: m[1]! });
        this.buf = this.buf.slice(m[0].length);
        continue;
      }
      // Could still become a token: wait for more text (unless the stream is over).
      if (!final && couldBeToken(this.buf)) break;
      text(this.buf[0]!);
      this.buf = this.buf.slice(1);
    }
    return out;
  }
}

function couldBeToken(s: string): boolean {
  return /^\[(?:\[(?:[DR]\d{0,4}\]?)?)?$/.test(s);
}

/** Ids referenced as tokens in a finished text. */
export function tokenIds(text: string): string[] {
  return [...text.matchAll(/\[\[(D\d{4}|R\d{3})\]\]/g)].map((m) => m[1]!);
}
