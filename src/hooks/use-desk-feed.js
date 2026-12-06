import { useEffect, useState } from "react";
import { chatPath } from "@/lib/office";

const connecting = "Connecting…";
const missingChat = "This chat is no longer in the local session folder.";

function useChatStream(path, token, onUnauthorized, watchIds) {
  const [stream, setStream] = useState({
    path: null, token: "", snapshots: {}, liveIds: new Set(), connection: connecting, error: "",
  });

  useEffect(() => {
    setStream((previous) => {
      // Keep only the chats still on screen, and only for the same unlock.
      const retained = path && token && watchIds && previous.token === token
        ? watchIds.split(",").filter((id) => previous.snapshots[id]?.messages)
        : [];
      return {
        path, token, connection: connecting, error: "", liveIds: new Set(),
        snapshots: Object.fromEntries(retained.map((id) => [id, previous.snapshots[id]])),
      };
    });
    if (!token || !path) return;
    const controller = new AbortController();
    const { signal } = controller;
    let retry;

    function update(change) {
      setStream((previous) => signal.aborted || previous.path !== path || previous.token !== token
        ? previous : { ...previous, ...change(previous) });
    }

    async function connect() {
      try {
        const response = await fetch(path, { signal, headers: { Authorization: "Bearer " + token } });
        if (signal.aborted) return;
        if (response.status === 401) return onUnauthorized();
        if (response.status === 404) {
          update(() => ({ connection: "Unavailable", error: missingChat }));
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
          const ids = Object.keys(changed);
          if (ids.length) update((previous) => ({
            snapshots: { ...previous.snapshots, ...changed },
            liveIds: new Set([...previous.liveIds, ...ids]),
            connection: "Live",
          }));
        }
      } catch {
        // Retain the saved transcript during a temporary disconnect.
      }
      if (!signal.aborted) {
        update(() => ({ connection: "Reconnecting…", liveIds: new Set() }));
        retry = setTimeout(connect, 1200);
      }
    }
    void connect();
    return () => { controller.abort(); clearTimeout(retry); };
  }, [path, token, onUnauthorized, watchIds]);

  return (id) => {
    const scoped = Boolean(token && path && stream.token === token);
    const current = scoped && stream.path === path;
    const saved = scoped ? stream.snapshots[id] : undefined;
    const feed = current || (watchIds && saved?.messages) ? saved : undefined;
    const connection = current ? stream.connection : connecting;
    return {
      feed,
      connection: feed?.unavailable ? "Unavailable" : connection === "Live" && !stream.liveIds.has(id) ? connecting : connection,
      error: feed?.unavailable ? missingChat : current ? stream.error : "",
    };
  };
}

export function useDeskFeed(id, token, onUnauthorized) {
  return useChatStream(chatPath(id) + "?watch=1", token, onUnauthorized)("desk");
}

export function useWorkspaceFeed(ids, token, onUnauthorized) {
  const watchIds = [...ids].sort().join(",");
  const path = watchIds ? "/api/chats/watch?ids=" + watchIds : null;
  return useChatStream(path, token, onUnauthorized, watchIds);
}
