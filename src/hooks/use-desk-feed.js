import { useEffect, useState } from "react";
import { chatPath } from "@/lib/office";

function useChatStream(path, token, onUnauthorized) {
  const [snapshots, setSnapshots] = useState({});
  const [connection, setConnection] = useState("Connecting…");
  const [error, setError] = useState("");

  useEffect(() => {
    setSnapshots({});
    setConnection("Connecting…");
    setError("");
    if (!token || !path) return;
    const controller = new AbortController();
    const { signal } = controller;
    let retry;

    async function connect() {
      try {
        const response = await fetch(path, { signal, headers: { Authorization: "Bearer " + token } });
        if (signal.aborted) return;
        if (response.status === 401) return onUnauthorized();
        if (response.status === 404) {
          setError("This chat is no longer in the local session folder.");
          setConnection("Unavailable");
          return;
        }
        if (!response.ok || !response.body) throw new Error("Could not connect to the desk.");
        let buffer = "";
        for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
          if (signal.aborted) return;
          const lines = (buffer + chunk).split("\n");
          buffer = lines.pop();
          const changed = {};
          for (const line of lines) {
            const snapshot = JSON.parse(line);
            if (snapshot.messages || snapshot.unavailable) changed[snapshot.id ?? "desk"] = snapshot;
          }
          if (Object.keys(changed).length) {
            setSnapshots((previous) => ({ ...previous, ...changed }));
            setConnection("Live");
          }
        }
      } catch {
        // Retain the saved transcript during a temporary disconnect.
      }
      if (!signal.aborted) {
        setConnection("Reconnecting…");
        retry = setTimeout(connect, 1200);
      }
    }
    void connect();
    return () => { controller.abort(); clearTimeout(retry); };
  }, [path, token, onUnauthorized]);

  return (id) => {
    const feed = snapshots[id];
    return {
      feed,
      connection: feed?.unavailable ? "Unavailable" : !feed && connection === "Live" ? "Connecting…" : connection,
      error: feed?.unavailable ? "This chat is no longer in the local session folder." : error,
    };
  };
}

export function useDeskFeed(id, token, onUnauthorized) {
  return useChatStream(chatPath(id) + "?watch=1", token, onUnauthorized)("desk");
}

export function useWorkspaceFeed(ids, token, onUnauthorized) {
  const path = ids.length ? "/api/chats/watch?ids=" + [...ids].sort().join(",") : null;
  return useChatStream(path, token, onUnauthorized);
}
