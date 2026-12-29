import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

/** Keeps live REST queries synchronized with the public WebSocket event stream. */
export function useLiveSocket() {
  const queryClient = useQueryClient();
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    let stopped = false;
    let socket: WebSocket | null = null;
    let retryDelay = 1000;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (stopped) return;
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      socket = new WebSocket(`${protocol}//${window.location.host}/api/ws/live`);
      socket.onopen = () => { setConnected(true); retryDelay = 1000; };
      socket.onmessage = event => {
        try {
          const message = JSON.parse(String(event.data));
          if (message?.type !== "live_snapshot") return;
          queryClient.setQueryData(["live-socket-snapshot"], message);
          void queryClient.invalidateQueries({
            predicate: query => query.queryKey.some(part =>
              typeof part === "string" && /(live|event)/i.test(part)),
          });
        } catch {
          // Ignore malformed frames; the REST queries remain the source of truth.
        }
      };
      socket.onclose = () => {
        setConnected(false);
        if (!stopped) {
          retryTimer = setTimeout(connect, retryDelay);
          retryDelay = Math.min(retryDelay * 2, 30000);
        }
      };
      socket.onerror = () => socket?.close();
    };

    connect();
    return () => {
      stopped = true;
      if (retryTimer) clearTimeout(retryTimer);
      socket?.close();
      setConnected(false);
    };
  }, [queryClient]);

  return connected;
}
