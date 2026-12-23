// Live order + cart updates from GET /api/events (SSE). The server closes the stream after a while;
// we reconnect, refreshing the session first if needed (the /api/me call refreshes on ACCESS_EXPIRED).
import { useEffect, useRef } from 'react';
import { api } from './api';

export type LiveEvent = { event: 'order.status' | 'cart.updated'; data: Record<string, unknown> };

export function useLiveEvents(onEvent: (e: LiveEvent) => void) {
  const handler = useRef(onEvent);
  handler.current = onEvent;
  useEffect(() => {
    let es: EventSource | null = null;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      if (stopped) return;
      es = new EventSource('/api/events');
      for (const name of ['order.status', 'cart.updated'] as const)
        es.addEventListener(name, (m) =>
          handler.current({ event: name, data: JSON.parse((m as MessageEvent<string>).data) }),
        );
      es.onerror = () => {
        es?.close();
        timer = setTimeout(() => {
          api('/api/me')
            .then(connect)
            .catch(() => undefined);
        }, 2000);
      };
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      es?.close();
    };
  }, []);
}
