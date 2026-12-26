import { useEffect, useRef, useState } from "react";

/**
 * A socket that comes back by itself. `onMessage` gets every event. `onOpen` runs each time a
 * line is up, the first time as well: whatever happened between drawing the page (or losing the
 * line) and this moment was sent to nobody, so the page has to reload its data.
 */
export function useLive<T>(path: string, onMessage: (event: T) => void, onOpen: () => void): { live: boolean; closed: number | null } {
  const [live, setLive] = useState(false);
  const [closed, setClosed] = useState<number | null>(null);
  const handlers = useRef({ onMessage, onOpen });
  handlers.current = { onMessage, onOpen };

  useEffect(() => {
    let socket: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout>;
    let beat: ReturnType<typeof setInterval>;
    let tries = 0;
    let stopped = false;

    const connect = () => {
      if (stopped) return;
      socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${path}`);
      socket.onopen = () => {
        setLive(true);
        handlers.current.onOpen();
        tries = 0;
        beat = setInterval(() => socket?.readyState === 1 && socket.send("ping"), 30_000);
      };
      socket.onmessage = (e) => {
        if (e.data !== "pong") handlers.current.onMessage(JSON.parse(e.data) as T);
      };
      socket.onclose = (e) => {
        clearInterval(beat);
        setLive(false);
        if (stopped) return;
        // 4001: the key was changed. 4100: the shop is gone. Coming back would not help.
        if (e.code >= 4000) return setClosed(e.code);
        retry = setTimeout(connect, Math.min(15_000, 600 * 2 ** tries++));
      };
    };
    const wake = () => {
      if (document.visibilityState === "visible" && socket && socket.readyState > 1) {
        clearTimeout(retry);
        tries = 0;
        connect();
      }
    };
    connect();
    document.addEventListener("visibilitychange", wake);
    return () => {
      stopped = true;
      clearTimeout(retry);
      clearInterval(beat);
      document.removeEventListener("visibilitychange", wake);
      socket?.close();
    };
  }, [path]);

  return { live, closed };
}

/** The current time, moving. Starts from the server's clock so the first paint matches. */
export function useNow(start: number, every = 15_000): number {
  const [now, setNow] = useState(start);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(t);
  }, [every]);
  return now;
}
