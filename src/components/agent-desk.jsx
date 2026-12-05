import React, { useEffect, useRef, useState } from "react";
import { ArrowUp, AudioLines, File, LockKeyhole, Paperclip, X } from "lucide-react";
import { Button } from "@/components/glass/button";
import { Badge } from "@/components/glass/badge";
import { ChatBubble, ChatMessage, ChatMeta, ChatThread, ChatTyping } from "@/components/glass/chat";
import { Textarea } from "@/components/glass/textarea";
import { OfficeDialog } from "@/components/glass/office-dialog";
import { api, chatPath, count, statusLabels, timeFormat } from "@/lib/office";
import { attachmentMediaType, FILE_LIMIT_TEXT, MAX_FILES, MAX_FILE_BYTES } from "../../public/chat-attachments.js";
import { MAX_IMAGE_BYTES } from "../../public/chat-images.js";

const labels = {
  ready: "Ready for a message", queued: "Waiting for Codex", started: "Turn started",
  thinking: "Thinking", command: "Running a command", commandDone: "Command finished",
  commandFailed: "Command failed", edit: "Editing files", editDone: "File changes finished",
  editFailed: "File change failed", tool: "Using tools", toolDone: "Tool finished",
  toolFailed: "Tool failed", input: "Waiting for input", inputReceived: "Input request finished",
  reply: "Reply saved", complete: "Turn complete", interrupted: "Turn interrupted", unknown: "State unknown",
};
const working = new Set(["thinking", "command", "edit", "tool"]);
const activityTime = new Intl.DateTimeFormat(undefined, { timeStyle: "medium" });

function useDeskFeed(id, token, onUnauthorized) {
  const [feed, setFeed] = useState();
  const [connection, setConnection] = useState("Connecting…");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    const { signal } = controller;
    let retry;
    setConnection("Connecting…");
    setError("");

    async function connect() {
      try {
        const response = await fetch(chatPath(id) + "?watch=1", {
          signal, headers: { Authorization: "Bearer " + token },
        });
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
          for (const line of lines) {
            const snapshot = JSON.parse(line);
            if (snapshot.messages) {
              setFeed(snapshot);
              setConnection("Live");
            }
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
  }, [id, token, onUnauthorized]);

  return { feed, connection, error };
}

function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const type = attachmentMediaType(file.name);
      const data = reader.result.slice(reader.result.indexOf(",") + 1);
      resolve({
        id: crypto.randomUUID(), file, data,
        preview: type?.startsWith("image/") ? "data:" + type + ";base64," + data : undefined,
      });
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function splitUserMessage(text) {
  const marker = "Attached files\n";
  const separator = text.lastIndexOf("\n\n" + marker);
  if (separator < 0 && !text.startsWith(marker)) return { text, files: [] };
  const start = separator < 0 ? 0 : separator + 2;
  // The hub adds these paths when it queues local documents for Codex.
  const files = text.slice(start + marker.length).split("\n").map((line) =>
    /^- (?:[a-z]:[\\/]|[\\/]).*[\\/]attachments[\\/]upload-[\w-]+[\\/]\d+-([^\\/\r\n]+)$/i.exec(line)?.[1]);
  return files.every(Boolean) ? { text: text.slice(0, start).trimEnd(), files } : { text, files: [] };
}

function DeskMessage({ message, grouped }) {
  const speaker = message.role === "user" ? "You" : "Codex";
  const time = Number.isFinite(message.sentAt) ? new Date(message.sentAt) : undefined;
  const { text, files } = message.role === "user" ? splitUserMessage(message.text) : { text: message.text, files: [] };
  return (
    <ChatMessage from={message.role} name={speaker} grouped={grouped}>
      <ChatBubble className="message-bubble">
        {text && (message.html && message.role === "assistant"
          ? <div className="chat-markdown" dangerouslySetInnerHTML={{ __html: message.html }} />
          : <p className="preserve-lines">{text}</p>)}
        {files.length > 0 && <div className="saved-documents">
          {files.map((name, index) => <span key={index} className="attachment-pill"><File /> {name}</span>)}
        </div>}
        {message.images?.length > 0 && (
          <div className="saved-images">
            {message.images.map((image, index) => image
              ? <img key={index} src={image} alt={"Attached image " + (index + 1)} loading="lazy" />
              : <span key={index} className="attachment-pill"><File /> Image attached</span>)}
          </div>
        )}
        {message.audioCount > 0 && <span className="attachment-pill"><AudioLines /> {count(message.audioCount, "audio attachment")}</span>}
      </ChatBubble>
      <ChatMeta time={time}>{time ? speaker + " · " + timeFormat.format(time) : speaker}</ChatMeta>
    </ChatMessage>
  );
}

function Activity({ activity, queue, connection, state }) {
  const detail = state === "queued" ? "Open this chat in Codex to pick up queued prompts."
    : state === "input" ? "Respond to the request in Codex."
    : state === "unknown" ? "No recent activity has been saved for this turn."
    : queue === null ? "Queue status is temporarily unavailable." : "";
  return (
    <div className="desk-activity">
      <div className="activity-line">
        <Badge variant={working.has(state) ? "tinted" : "secondary"} role="status">
          <i className="status-dot" data-state={state} /> {labels[state] ?? connection}
        </Badge>
        {!!queue?.pending && <Badge variant="outline" title={queue.oldestAt ? "Oldest queued prompt since " + timeFormat.format(queue.oldestAt) : undefined}>{queue.pending} queued</Badge>}
        {activity?.events.length > 0 && (
          <details className="activity-history">
            <summary>Recent activity</summary>
            <ol className="panel-scroll">
              {activity.events.map(({ kind, at }, index) =>
                <li key={index}>{labels[kind]} {at != null && <time dateTime={new Date(at).toISOString()}>{activityTime.format(at)}</time>}</li>)}
            </ol>
          </details>
        )}
        <span className="activity-connection" data-live={connection === "Live"} role="status">{connection}</span>
      </div>
      {detail && <p className="secondary-text">{detail}</p>}
    </div>
  );
}

export function AgentDesk({ chat, room, token, onClose, onUnlock, onUnauthorized }) {
  const { feed, connection, error } = useDeskFeed(chat.id, token, onUnauthorized);
  const picker = useRef(null);
  const inFlight = useRef(false);
  const [prompt, setPrompt] = useState("");
  const [files, setFiles] = useState([]);
  const [starting, setStarting] = useState(false);
  const [reading, setReading] = useState(false);
  const [drop, setDrop] = useState(false);
  const [notice, setNotice] = useState("");
  const busy = reading || starting;
  const { messages = [], activity, queue } = feed ?? {};
  const state = queue?.pending > 0 && !working.has(activity?.state) && activity?.state !== "input"
    ? "queued" : activity?.state;

  async function attach(selection) {
    if (!token || busy || !selection.length) return;
    const next = [...selection];
    const all = [...files.map(({ file }) => file), ...next];
    const bytes = all.reduce((total, file) => total + file.size, 0);
    const imageBytes = all.filter(({ name }) => attachmentMediaType(name)?.startsWith("image/"))
      .reduce((total, file) => total + file.size, 0);
    if (next.some((file) => !file.size || !file.name.trim() || file.name.length > 180) ||
        all.length > MAX_FILES || bytes > MAX_FILE_BYTES || imageBytes > MAX_IMAGE_BYTES) {
      setNotice(FILE_LIMIT_TEXT);
      return;
    }
    setReading(true);
    setNotice("");
    try {
      const uploads = await Promise.all(next.map(readFile));
      setFiles((current) => [...current, ...uploads]);
    } catch {
      setNotice("Couldn’t read the selected files.");
    } finally {
      setReading(false);
    }
  }

  async function send(event) {
    event.preventDefault();
    if (inFlight.current || busy) return;
    const text = prompt.trim();
    if (!text && !files.length) return;
    inFlight.current = true;
    setStarting(true);
    setNotice("");
    try {
      await api(chatPath(chat.id), {
        method: "POST", token, body: { prompt: text, files: files.map(({ file, data }) => ({ name: file.name, data })) },
      });
      setPrompt((current) => current.trim() === text ? "" : current);
      setFiles([]);
    } catch (problem) {
      if (problem.status === 401) onUnauthorized();
      setNotice(problem.message);
    } finally {
      setStarting(false);
      inFlight.current = false;
    }
  }

  function fileDrag(event) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = token && !busy ? "copy" : "none";
    setDrop(Boolean(token && !busy));
  }

  return (
    <OfficeDialog title={chat.title} subtitle={room.roomName} onClose={onClose} className="desk-dialog"
      onDragOver={fileDrag}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDrop(false); }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDrop(false);
        void attach(event.dataTransfer.files);
      }}>
      <details className="session-details">
        <summary>Session details</summary>
        <dl>
          <dt>Observed state</dt><dd>{statusLabels[chat.status]}</dd>
          <dt>Last saved activity</dt><dd>{timeFormat.format(new Date(chat.updatedAt))}</dd>
          <dt>Working folder</dt><dd>{chat.cwd}</dd>
          <dt>Codex chat ID</dt><dd><code>{chat.id}</code></dd>
        </dl>
      </details>
      {token ? <>
        <Activity activity={activity} queue={queue} connection={connection} state={state} />
        {error && <p role="alert" className="inline-error">{error}</p>}
        <ChatThread className="desk-history" hasOlder={false} aria-label="Recent messages">
          {messages.map((message, index) => <DeskMessage key={message.role + "-" + (message.sentAt ?? index) + "-" + index}
            message={message} grouped={index > 0 && messages[index - 1].role === message.role} />)}
          {!messages.length && <p className="history-empty">{feed ? "No recent saved messages." : "Loading recent messages…"}</p>}
          {connection === "Live" && working.has(state) &&
            <ChatMessage from="assistant" name="Codex" className="working-message">
              <div className="typing-line">
                <ChatTyping aria-label={"Codex · " + labels[state]} />
                <span>{labels[state]}</span>
              </div>
            </ChatMessage>}
        </ChatThread>
        <form className="desk-composer" data-drop={drop} onSubmit={send} onPaste={(event) => {
          const pasted = event.clipboardData?.files;
          if (!pasted?.length) return;
          event.preventDefault();
          void attach(pasted);
        }}>
          <label htmlFor="desk-message">Message to {room.roomName} | {chat.title}</label>
          {!!files.length && <ul className="draft-files" aria-label="Attached files">
            {files.map(({ id, file, preview }) => <li key={id} className="glass-subtle rounded-control">
              {preview ? <img src={preview} alt="" /> : <File aria-hidden />}
              <span title={file.name}>{file.name}</span>
              <Button type="button" variant="ghost" size="icon-xs" disabled={busy} aria-label={"Remove " + file.name}
                onClick={() => setFiles((current) => current.filter((attachment) => attachment.id !== id))}><X /></Button>
            </li>)}
          </ul>}
          <div className="composer-field">
            <input ref={picker} type="file" multiple hidden onChange={(event) => {
              void attach(event.target.files);
              event.target.value = "";
            }} />
            <Button type="button" variant="secondary" size="icon-sm" aria-label="Attach files" title="Attach files"
              disabled={busy} onClick={() => picker.current.click()}><Paperclip /></Button>
            <Textarea id="desk-message" rows={1} maxRows={4} maxLength={4000} placeholder="Message"
              value={prompt} onChange={(event) => setPrompt(event.target.value)} />
            <Button type="submit" size="icon-sm" aria-label="Send to Codex" title="Send to Codex" loading={starting}
              disabled={busy || (!prompt.trim() && !files.length)}><ArrowUp /></Button>
          </div>
          {notice && <p className="inline-error" role="status">{notice}</p>}
        </form>
      </> : (
        <div className="desk-locked">
          <p className="secondary-text">Unlock to view the conversation and send a message.</p>
          <Button type="button" onClick={onUnlock}><LockKeyhole /> Unlock desk chat</Button>
        </div>
      )}
    </OfficeDialog>
  );
}
