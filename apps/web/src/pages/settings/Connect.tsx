// MCP tokens (PLAN.md 16.1): create / revoke, and copy-paste config for MCP clients.
import { useCallback, useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { btnPrimary, btnQuiet, card, input, pageTitle } from '../../lib/ui';

type Token = {
  id: string;
  label: string | null;
  created_at: string;
  expires_at: string;
  last_used_at: string | null;
};
const day = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { dateStyle: 'medium' });

export function ConnectSettings() {
  const [tokens, setTokens] = useState<Token[]>([]);
  const [label, setLabel] = useState('');
  const [fresh, setFresh] = useState<string | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    api<{ tokens: Token[] }>('/api/me/tokens')
      .then((r) => setTokens(r.tokens))
      .catch(() => undefined);
  }, []);
  useEffect(load, [load]);
  const run = async (fn: () => Promise<void>) => {
    setError('');
    try {
      await fn();
      load();
    } catch (e) {
      setError((e as ApiError).message);
    }
  };
  const create = () =>
    run(async () => {
      const r = await api<{ token: string }>('/api/me/tokens', {
        body: label.trim() ? { label: label.trim() } : {},
      });
      setFresh(r.token);
      setLabel('');
    });

  const url = `${location.origin}/mcp`;
  const tok = fresh ?? '<your token>';
  const configs: Array<[string, string]> = [
    [
      'Cursor (~/.cursor/mcp.json)',
      JSON.stringify(
        { mcpServers: { twiggy: { url, headers: { Authorization: `Bearer ${tok}` } } } },
        null,
        2,
      ),
    ],
    [
      'Claude Desktop (via mcp-remote bridge)',
      JSON.stringify(
        {
          mcpServers: {
            twiggy: {
              command: 'npx',
              args: ['mcp-remote', url, '--header', `Authorization: Bearer ${tok}`],
            },
          },
        },
        null,
        2,
      ),
    ],
    [
      'MCP Inspector',
      `npx @modelcontextprotocol/inspector\n# Transport: Streamable HTTP · URL: ${url}\n# Header: Authorization: Bearer ${tok}`,
    ],
  ];

  return (
    <div className="space-y-5">
      <h1 className={pageTitle}>Connect an AI agent</h1>
      <p className="text-sm leading-6 text-fg-2">
        A token lets an MCP client order for you, with the same diet, allergy and confirmation
        checks as Genie.
      </p>
      <div className="flex gap-2">
        <input
          className={`${input} flex-1`}
          placeholder="Label (e.g. Cursor on laptop)"
          value={label}
          maxLength={60}
          onChange={(e) => setLabel(e.target.value)}
        />
        <button onClick={() => void create()} className={`${btnPrimary} shrink-0`}>
          Create token
        </button>
      </div>
      {fresh && (
        <div className="rounded-[14px] border border-warn/40 bg-warn/10 p-4 text-sm">
          <p className="font-medium text-warn">Copy it now: it is shown only once.</p>
          <div className="mt-2 flex items-center gap-2">
            <code className="flex-1 break-all rounded-md border border-line bg-deep px-2 py-1.5 font-mono text-xs text-fg">
              {fresh}
            </code>
            <button onClick={() => void navigator.clipboard.writeText(fresh)} className={btnQuiet}>
              <Copy size={16} strokeWidth={1.5} aria-hidden />
              Copy
            </button>
          </div>
        </div>
      )}
      {error && <p className="text-sm text-bad">{error}</p>}
      <ul className={`${card} divide-y divide-line text-sm`}>
        {!tokens.length && <li className="p-4 text-muted">No active tokens.</li>}
        {tokens.map((t) => (
          <li key={t.id} className="flex items-center justify-between gap-4 p-4">
            <span>
              <span className="font-medium">{t.label ?? 'Untitled token'}</span>
              <span className="mt-0.5 block text-xs text-muted">
                Created {day(t.created_at)} · expires {day(t.expires_at)} ·{' '}
                {t.last_used_at ? `last used ${day(t.last_used_at)}` : 'never used'}
              </span>
            </span>
            <button
              onClick={() =>
                void run(() =>
                  api(`/api/me/tokens/${t.id}`, { method: 'DELETE' }).then(() => undefined),
                )
              }
              className="text-xs text-bad transition-colors hover:text-fg"
            >
              Revoke
            </button>
          </li>
        ))}
      </ul>
      {tokens.length > 1 && (
        <button
          onClick={() =>
            void run(() => api('/api/me/tokens', { method: 'DELETE' }).then(() => undefined))
          }
          className="text-sm text-bad transition-colors hover:text-fg"
        >
          Revoke all tokens
        </button>
      )}
      <div className="space-y-4 pt-2">
        {configs.map(([name, body]) => (
          <div key={name}>
            <div className="mb-1.5 flex items-center justify-between text-sm">
              {name}
              <button onClick={() => void navigator.clipboard.writeText(body)} className={btnQuiet}>
                <Copy size={16} strokeWidth={1.5} aria-hidden />
                Copy
              </button>
            </div>
            <pre className="overflow-x-auto rounded-lg border border-line bg-deep p-4 font-mono text-xs leading-5 text-fg-2">
              {body}
            </pre>
          </div>
        ))}
      </div>
    </div>
  );
}
