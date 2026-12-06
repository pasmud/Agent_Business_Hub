import React, { memo, useEffect, useId, useRef, useState } from "react";
import {
  ArrowUp, AudioLines, Clock3, File, GripVertical, LockKeyhole, Maximize2, Mic, MicOff, Minimize2,
  PanelTop, Paperclip, Pencil, Terminal, Wrench, X,
} from "lucide-react";
import { Button } from "@/components/glass/button";
import { ControlPopover } from "@/components/control-popover";
import { ChatBubble, ChatMessage, ChatMeta, ChatThread } from "@/components/glass/chat";
import { Spinner } from "@/components/glass/spinner";
import { Textarea } from "@/components/glass/textarea";
import { OfficeDialog } from "@/components/glass/office-dialog";
import { Card } from "@/components/glass/card";
import { BorderGlow } from "@/components/border-glow";
import { ChatTagPicker } from "@/components/chat-tag";
import { DeskControls } from "@/components/desk-controls";
import { DictationOrb } from "@/components/dictation-orb";
import { useDeskSize } from "@/components/desk-resize";
import { MarkdownReply } from "@/components/markdown-reply";
import { useDictation } from "@/hooks/use-dictation";
import { useDeskFeed } from "@/hooks/use-desk-feed";
import { changeDraft, leaveEdit, readDraft, useDraft } from "@/lib/drafts";
import { api, chatPath, count, statusLabels, timeFormat } from "@/lib/office";
import { attachmentMediaType, FILE_LIMIT_TEXT, MAX_FILES, MAX_FILE_BYTES, splitLocalAttachments } from "../../public/chat-attachments.js";
import { MAX_IMAGE_BYTES } from "../../public/chat-images.js";
import { MAX_PROMPT_LENGTH, PROMPT_LIMIT_TEXT } from "../../public/chat-limits.js";

const labels = {
  ready: "Ready for a message", queued: "Waiting for Codex", started: "Turn started",
  thinking: "Thinking", command: "Running a command", commandDone: "Command finished",
  commandFailed: "Command failed", edit: "Editing files", editDone: "File changes finished",
  editFailed: "File change failed", tool: "Using tools", toolDone: "Tool finished",
  toolFailed: "Tool failed", input: "Waiting for input", inputReceived: "Input request finished",
  reply: "Reply saved", complete: "Turn complete", interrupted: "Turn interrupted", unknown: "State unknown",
};
const working = new Set(["thinking", "command", "edit", "tool"]);
const toolIcons = { command: Terminal, edit: Pencil, tool: Wrench };
const activityTime = new Intl.DateTimeFormat(undefined, { timeStyle: "medium" });

function appendDictation(text, words) {
  if (!words) return text;
  const gap = text && !/\s$/.test(text) ? " " : "";
  return text + gap + words;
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

const DeskMessage = memo(function DeskMessage({ message, grouped, agentName, onEdit, editDisabled, bubbleRef }) {
  const isUser = message.role === "user";
  const speaker = isUser ? "You" : agentName;
  const time = Number.isFinite(message.sentAt) ? new Date(message.sentAt) : undefined;
  const { text, files } = isUser ? splitLocalAttachments(message.text) : { text: message.text, files: [] };
  return (
    <ChatMessage from={message.role} name={speaker} grouped={grouped}>
      <ChatBubble ref={bubbleRef} className="message-bubble">
        {text && (message.html && !isUser
          ? <MarkdownReply html={message.html} />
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
      <ChatMeta time={time}>
        {time ? speaker + " · " + timeFormat.format(time) : speaker}
        {isUser && <Button type="button" size="icon-xs" variant="ghost" title="Edit and resend"
          aria-label="Edit and resend" disabled={editDisabled} onClick={() => onEdit(text, Boolean(files.length || message.images?.length || message.audioCount))}>
          <Pencil aria-hidden />
        </Button>}
      </ChatMeta>
    </ChatMessage>
  );
});

export function deskState(chat) {
  return chat.status === "working" ? "working" : chat.replyCompletedAt ? "done" : chat.status === "unknown" ? "unknown" : "idle";
}

export const deskStateLabels = { working: "Working", done: "Done", idle: "Idle", unknown: "State unknown" };

function DeskStatus({ chat, activity }) {
  let state = deskState(chat);
  if (working.has(activity?.state) || activity?.state === "input") state = "working";
  if (["reply", "complete"].includes(activity?.state)) state = "done";
  if (activity?.state === "interrupted") state = "idle";
  if (activity?.state === "unknown") state = "unknown";
  return <span className="desk-window-status" role="status" aria-label={deskStateLabels[state]} title={deskStateLabels[state]}>
    <i className="status-dot" data-state={state} aria-hidden />
  </span>;
}

function Activity({ title, activity, queue, connection, state, listening, notice, success }) {
  const queueDetail = {
    starting: "Starting this chat in Codex…",
    ready: "Codex has loaded the chat. It will pick up queued prompts when ready.",
    owned: "Another Codex window has this chat loaded and can pick up the prompt.",
    unavailable: "Codex couldn’t start this chat in the background. Retry or open it in Codex.",
  }[queue?.dispatch] ?? "Resume this chat to pick up its queued prompts.";
  const detail = state === "queued" ? queueDetail
    : state === "input" ? "Respond to the request in Codex."
    : state === "unknown" ? "No recent activity has been saved for this turn."
    : queue === null ? "Queue status is temporarily unavailable." : "";
  const status = state === "queued" && queue?.dispatch === "starting" ? "Starting Codex" : labels[state] ?? connection;
  const visibleStatus = notice || (listening ? "Listening…" : status);
  const trigger = <>
    {listening ? <span className="dictation-wave" aria-hidden><i /><i /><i /><i /></span> : <i className="status-dot" data-state={state} />}
    <span className="composer-state-label" title={visibleStatus} role="status">{visibleStatus}</span>
    {!!queue?.pending && <span className="composer-queue-count" title={count(queue.pending, "queued prompt")}>
      <Clock3 aria-hidden />{queue.pending}
    </span>}
  </>;
  return <>
    <ControlPopover label={"Chat activity for " + title} className="composer-activity" trigger={trigger}>
      <div className="activity-line">
        <strong>{listening ? "Listening…" : status}</strong>
        <span className="activity-connection" data-live={connection === "Live"}>{connection}</span>
      </div>
      {notice && <p className="inline-error">{notice}</p>}
      {detail && <p className="secondary-text">{detail}</p>}
      {activity?.events.length > 0 && <ol className="activity-events" aria-label="Recent activity">
        {activity.events.map(({ kind, at }, index) =>
          <li key={index}>{labels[kind]} {at != null && <time dateTime={new Date(at).toISOString()}>{activityTime.format(at)}</time>}</li>)}
      </ol>}
    </ControlPopover>
    {success && <span className="sr-only" role="status">{success}</span>}
  </>;
}

function WorkingMessage({ title, state }) {
  const ToolIcon = toolIcons[state];
  return <ChatMessage from="assistant" name={title} data-transient>
    <ChatBubble className="reply-activity" data-working-state={state} role="status" aria-label={title + " · " + labels[state]}>
      {ToolIcon
        ? <span className="reply-tool-symbol" aria-hidden><ToolIcon /></span>
        : <span className="reply-thinking-dots" aria-hidden><i /><i /><i /></span>}
      <span>{labels[state]}</span>
    </ChatBubble>
  </ChatMessage>;
}

export function AgentDesk(props) {
  const size = useDeskSize();
  const deskFeed = useDeskFeed(props.chat.id, props.token, props.onUnauthorized);
  return <DeskWindow {...props} size={size} deskFeed={deskFeed} />;
}

export function DeskWindow({
  chat, room, token, onClose, onUnlock, onUnauthorized, onDock, moveHandle, size, deskFeed, maximized, onToggleMaximized,
  canViewReply, onReplyViewed, onTagChange,
}) {
  const { feed, connection, error } = deskFeed;
  const composerId = useId();
  const picker = useRef(null);
  const textarea = useRef(null);
  const replyBubble = useRef(null);
  const [focused, setFocused] = useState(false);
  const { text: prompt, files, sending: starting, reading, edit } = useDraft(chat.id);
  const [queueRevision, setQueueRevision] = useState(0);
  const [drop, setDrop] = useState(false);
  const [notice, setNotice] = useState("");
  const [success, setSuccess] = useState("");
  const { messages = [], activity, queue } = (token && feed) || {};
  const { completedAt, messageId } = activity?.completedReply ?? {};
  const viewing = canViewReply && Boolean(size || maximized || focused);

  useEffect(() => {
    if (!viewing || !completedAt) return;
    const bubble = replyBubble.current;
    // Legacy completion records can lack a matching saved message.
    let visible = !bubble;
    let acknowledged = false;
    function acknowledge() {
      if (!acknowledged && visible && document.visibilityState === "visible") {
        acknowledged = true;
        onReplyViewed(chat.id, completedAt);
      }
    }
    const observer = bubble && new IntersectionObserver(([entry]) => {
      visible = entry.intersectionRatio > 0;
      acknowledge();
    });
    observer?.observe(bubble);
    document.addEventListener("visibilitychange", acknowledge);
    acknowledge();
    return () => {
      observer?.disconnect();
      document.removeEventListener("visibilitychange", acknowledge);
    };
  }, [viewing, completedAt, messageId, chat.id, onReplyViewed]);

  const state = queue?.pending > 0 && !working.has(activity?.state) && activity?.state !== "input"
    ? "queued" : activity?.state;
  const typing = connection === "Live" && working.has(state);
  const motionKey = feed ? (messages.at(-1)?.id ?? "") + ":" + (typing ? state : "") : undefined;
  const busy = reading || starting;
  const editingQueue = edit?.kind === "queued";
  const update = (changes) => changeDraft(chat.id, (draft) => ({ ...draft, ...changes }));
  const voice = useDictation((words) => {
    changeDraft(chat.id, (draft) => draft.sending ? draft : { ...draft, text: appendDictation(draft.text, words) });
  }, setNotice, Boolean(token));

  function beginEdit(kind, text, options = {}) {
    const current = readDraft(chat.id);
    if (busy || current.edit) return;
    update({ text, files: [], edit: { kind, ...options, previousText: current.text, previousFiles: current.files } });
    setNotice("");
    setSuccess("");
    textarea.current?.focus();
  }

  function cancelEdit() {
    changeDraft(chat.id, (current) => current.edit ? leaveEdit(current) : current);
  }

  async function attach(selection) {
    const current = readDraft(chat.id);
    if (!token || current.sending || current.reading || current.edit?.kind === "queued" || !selection.length) return;
    const next = [...selection];
    const all = [...current.files.map(({ file }) => file), ...next];
    const bytes = all.reduce((total, file) => total + file.size, 0);
    const imageBytes = all.filter(({ name }) => attachmentMediaType(name)?.startsWith("image/"))
      .reduce((total, file) => total + file.size, 0);
    if (next.some((file) => !file.size || !file.name.trim() || file.name.length > 180) ||
        all.length > MAX_FILES || bytes > MAX_FILE_BYTES || imageBytes > MAX_IMAGE_BYTES) {
      setNotice(FILE_LIMIT_TEXT);
      return;
    }
    update({ reading: true });
    setNotice("");
    try {
      const uploads = await Promise.all(next.map(readFile));
      changeDraft(chat.id, (draft) => ({ ...draft, files: [...draft.files, ...uploads] }));
    } catch {
      setNotice("Couldn’t read the selected files.");
    } finally {
      update({ reading: false });
    }
  }

  async function send(event) {
    event.preventDefault();
    const current = readDraft(chat.id);
    const hasAttachments = current.files.length || current.edit?.attachments;
    if (!token || current.sending || current.reading || (!voice.listening && !current.text.trim() && !hasAttachments)) return;
    if (current.text.trim().length > MAX_PROMPT_LENGTH) {
      setNotice(PROMPT_LIMIT_TEXT);
      return;
    }
    const queuedEdit = current.edit?.kind === "queued";
    update({ sending: true });
    setNotice("");
    setSuccess("");
    try {
      const finalWords = voice.finish();
      const outgoing = appendDictation(current.text, finalWords ? await finalWords : "");
      const text = outgoing.trim();
      if (!text && !hasAttachments) return;
      if (outgoing !== current.text) changeDraft(chat.id, (draft) =>
        draft.text === current.text ? { ...draft, text: outgoing } : draft);
      if (text.length > MAX_PROMPT_LENGTH) {
        setNotice(PROMPT_LIMIT_TEXT);
        return;
      }
      await api(chatPath(chat.id) + (queuedEdit ? "/queue" : ""), { method: "POST", token, body: queuedEdit
        ? { type: "edit", id: current.edit.id, prompt: text }
        : { prompt: text, files: current.files.map(({ file, data }) => ({ name: file.name, data })) } });
      changeDraft(chat.id, (draft) => draft.edit
        ? leaveEdit(draft)
        : { ...draft, text: draft.text === outgoing ? "" : draft.text, files: [] });
      setQueueRevision((revision) => revision + 1);
      setSuccess(queuedEdit ? "Queued prompt updated." : "Prompt queued.");
    } catch (problem) {
      if (problem.status === 401) onUnauthorized();
      setNotice(problem.message);
    } finally {
      update({ sending: false });
    }
  }

  function fileDrag(event) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = token && !busy ? "copy" : "none";
    setDrop(Boolean(token && !busy));
  }

  const dragEvents = {
    onDragOver: fileDrag,
    onDragLeave: (event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDrop(false); },
    onDrop: (event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDrop(false);
        void attach(event.dataTransfer.files);
    },
  };
  const indicator = <DeskStatus chat={chat} activity={activity} />;
  const tagPicker = <ChatTagPicker chat={chat} onChange={onTagChange} />;
  const borderGlow = <BorderGlow active={activity ? typing : chat.status === "working"} />;
  const body = <>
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
        {error && <p role="alert" className="inline-error">{error}</p>}
        <ChatThread className="desk-history" hasOlder={false} motionKey={motionKey} aria-label="Recent messages"
          data-dictating={voice.listening || undefined} overlay={voice.listening && <DictationOrb voiceLevel={voice.voiceLevel} />}>
          {messages.map((message, index) => <DeskMessage key={message.id}
            message={message} agentName={chat.title} grouped={index > 0 && messages[index - 1].role === message.role}
            bubbleRef={message.id === messageId ? replyBubble : undefined}
            editDisabled={busy || Boolean(edit)} onEdit={(text, hasMedia) => beginEdit("saved", text, { hasMedia })} />)}
          {!messages.length && !error && (feed
            ? <p className="history-empty">No recent saved messages.</p>
            : <div className="history-empty history-loading" role="status">
              <Spinner aria-hidden className="size-5" />
              <span>{connection === "Reconnecting…" ? "Reconnecting to chat…" : "Loading recent messages…"}</span>
            </div>)}
          {typing && <WorkingMessage title={chat.title} state={state} />}
        </ChatThread>
        <DeskControls id={chat.id} title={chat.title} activity={activity} queue={queue} queueRevision={queueRevision}
          token={token} busy={busy || Boolean(edit)} onUnauthorized={onUnauthorized}
          activityStatus={<Activity title={chat.title} activity={activity} queue={queue} connection={connection} state={state}
            listening={voice.listening} notice={notice} success={success} />}
          onEdit={(item) => beginEdit("queued", item.text, { id: item.id, attachments: Boolean(item.files.length || item.mediaCount) })}
          onWithdraw={(id) => { if (readDraft(chat.id).edit?.id === id && !readDraft(chat.id).sending) cancelEdit(); }}>
          <form className="desk-composer" data-drop={drop} onSubmit={send} onPaste={(event) => {
            const pasted = event.clipboardData?.files;
            if (!pasted?.length) return;
            event.preventDefault();
            void attach(pasted);
          }}>
            <label htmlFor={composerId}>Message to {room.roomName} | {chat.title}</label>
            {edit && <div className="compose-edit">
              <span>{editingQueue ? "Editing queued prompt" : "Revising a sent prompt"}</span>
              <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={cancelEdit}>Cancel edit</Button>
              {edit.hasMedia && <p>Attach any files you want to send with this revision.</p>}
            </div>}
            {!!files.length && <ul className="draft-files" aria-label="Attached files">
              {files.map(({ id, file, preview }) => <li key={id} className="glass-subtle rounded-control">
                {preview ? <img src={preview} alt="" /> : <File aria-hidden />}
                <span title={file.name}>{file.name}</span>
                <Button type="button" variant="ghost" size="icon-xs" disabled={busy} aria-label={"Remove " + file.name}
                  onClick={() => update({ files: readDraft(chat.id).files.filter((attachment) => attachment.id !== id) })}><X /></Button>
              </li>)}
            </ul>}
            <div className="composer-field">
              <input ref={picker} type="file" multiple hidden onChange={(event) => {
                void attach(event.target.files);
                event.target.value = "";
              }} />
              <Button type="button" variant="secondary" size="icon-sm" aria-label="Attach files" title="Attach files"
                disabled={busy || editingQueue} onClick={() => picker.current.click()}><Paperclip /></Button>
              <Textarea id={composerId} ref={textarea} rows={1} maxRows={4} placeholder="Message"
                value={prompt} disabled={starting && Boolean(edit)} onChange={(event) => {
                  const text = event.target.value;
                  setSuccess("");
                  if (notice === PROMPT_LIMIT_TEXT && text.trim().length <= MAX_PROMPT_LENGTH) setNotice("");
                  update({ text });
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                    event.preventDefault();
                    void send(event);
                  }
                }} />
              <Button type="button" size="icon-sm" variant={voice.listening ? "tinted" : "ghost"}
                aria-label={voice.listening ? "Stop dictation" : "Dictate message"} aria-pressed={voice.listening}
                title={voice.available ? (voice.listening ? "Stop dictation" : "Dictate with browser speech recognition") : "Dictation is unavailable in this browser"}
                disabled={!voice.available || (busy && !voice.listening)}
                onClick={() => { setNotice(""); setSuccess(""); voice.toggle(); }}>
                {voice.listening ? <MicOff /> : <Mic />}
              </Button>
              <Button type="submit" size="icon-sm" aria-label={editingQueue ? "Update queued prompt" : edit ? "Send revised prompt" : "Send to " + chat.title}
                title={editingQueue ? "Update queued prompt" : edit ? "Send revised prompt" : "Send message"} loading={starting}
                disabled={busy || (!voice.listening && !prompt.trim() && !files.length && !edit?.attachments)}><ArrowUp /></Button>
            </div>
          </form>
        </DeskControls>
      </> : (
        <div className="desk-locked">
          <p className="secondary-text">Unlock to view the conversation and send a message.</p>
          <Button type="button" onClick={onUnlock}><LockKeyhole /> Unlock desk chat</Button>
        </div>
      )}
  </>;

  if (size) return <OfficeDialog title={chat.title} subtitle={room.roomName} onClose={onClose}
    className="desk-dialog" style={size.style} data-chat-tag={chat.colorTag} indicator={indicator} {...dragEvents}
    actions={<>{tagPicker}<Button type="button" size="sm" variant="tinted" title="Dock in workspace" aria-label="Dock chat" onClick={onDock}>
      <PanelTop aria-hidden /><span className="dock-label">Dock chat</span>
    </Button></>}>
    {body}
    {borderGlow}
    {size.handles}
  </OfficeDialog>;

  return <Card id={"dock-chat-" + chat.id} role="region" aria-label={chat.title + " chat"} tabIndex={-1}
    onFocus={() => setFocused(true)}
    onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}
    data-maximized={maximized || undefined} data-chat-tag={chat.colorTag} material="solid" elevation="flat" size="sm" className="docked-desk" {...dragEvents}>
    <header className="dialog-heading">
      <div className="min-w-0"><p className="secondary-text">{room.roomName}</p><h2 title={chat.title}>{indicator}{chat.title}</h2></div>
      <div className="dialog-actions">
        {tagPicker}
        {!maximized && moveHandle && <Button type="button" variant="ghost" size="icon-xs" className="pane-move"
          aria-label={"Move " + chat.title} title="Drag or move this chat" {...moveHandle}><GripVertical aria-hidden /></Button>}
        <Button type="button" variant={maximized ? "tinted" : "ghost"} size={maximized ? "sm" : "icon-xs"} onClick={onToggleMaximized}
          aria-label={maximized ? undefined : "Maximize " + chat.title}
          title={maximized ? "Restore workspace layout" : "Maximize chat"}>
          {maximized ? <><Minimize2 aria-hidden /> Back to layout</> : <Maximize2 aria-hidden />}
        </Button>
        {!maximized && <Button type="button" variant="ghost" size="icon-xs" onClick={onClose}
          aria-label={"Undock " + chat.title} title="Undock chat"><X /></Button>}
      </div>
    </header>
    {body}
    {borderGlow}
  </Card>;
}
