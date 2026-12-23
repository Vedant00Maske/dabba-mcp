// MCP tokens (PLAN.md 16.1): create / revoke, and copy-paste config for MCP clients.
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../../lib/api';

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
      <h1 className="text-xl font-semibold">Connect an AI agent</h1>
      <p className="text-sm text-stone-500">
        A token lets an MCP client order for you, with the same diet, allergy and confirmation
        checks as Genie.
      </p>
      <div className="flex gap-2">
        <input
          className="flex-1 rounded-lg border border-stone-300 px-3 py-2 text-sm"
          placeholder="Label (e.g. Cursor on laptop)"
          value={label}
          maxLength={60}
          onChange={(e) => setLabel(e.target.value)}
        />
        <button
          onClick={() => void create()}
          className="rounded-lg bg-brand-600 px-4 text-sm font-medium text-white hover:bg-brand-700"
        >
          Create token
        </button>
      </div>
      {fresh && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm">
          <p className="font-medium">Copy it now: it is shown only once.</p>
          <div className="mt-1 flex gap-2">
            <code className="flex-1 break-all rounded bg-white px-2 py-1 font-mono text-xs">
              {fresh}
            </code>
            <button
              onClick={() => void navigator.clipboard.writeText(fresh)}
              className="rounded border border-stone-300 px-2 text-xs"
            >
              Copy
            </button>
          </div>
        </div>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
      <ul className="divide-y divide-stone-100 rounded-xl border border-stone-200 bg-white text-sm">
        {!tokens.length && <li className="p-3 text-stone-500">No active tokens.</li>}
        {tokens.map((t) => (
          <li key={t.id} className="flex items-center justify-between p-3">
            <span>
              <span className="font-medium">{t.label ?? 'Untitled token'}</span>
              <span className="block text-xs text-stone-500">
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
              className="text-xs text-red-600 hover:underline"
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
          className="text-sm text-red-600 hover:underline"
        >
          Revoke all tokens
        </button>
      )}
      <div className="space-y-3">
        {configs.map(([name, body]) => (
          <div key={name}>
            <div className="mb-1 flex items-center justify-between text-sm font-medium">
              {name}
              <button
                onClick={() => void navigator.clipboard.writeText(body)}
                className="text-xs font-normal text-brand-600 hover:underline"
              >
                Copy
              </button>
            </div>
            <pre className="overflow-x-auto rounded-lg bg-stone-900 p-3 text-xs text-stone-100">
              {body}
            </pre>
          </div>
        ))}
      </div>
    </div>
  );
}
