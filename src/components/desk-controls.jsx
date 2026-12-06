import React, { useEffect, useId, useRef, useState } from "react";
import { ArrowUpRight, ChevronUp, Clock3, Paperclip, Pencil, Play, Square, X } from "lucide-react";
import { Button } from "@/components/glass/button";
import { ChatBubble, ChatMessage, ChatMeta } from "@/components/glass/chat";
import { Spinner } from "@/components/glass/spinner";
import { ControlPopover } from "@/components/control-popover";
import { Select } from "@/components/glass/select";
import { api, chatPath, count } from "@/lib/office";

const firstQueuePage = [null];

function thinkingLabel(effort) {
  if (!effort) return "Unavailable";
  if (effort === "none") return "Off";
  if (effort === "xhigh") return "Extra high";
  return effort[0].toUpperCase() + effort.slice(1).replace(/[-_]/g, " ");
}

function QueuedMessage({ item, number, busy, action, onEdit, onWithdraw }) {
  const attachments = item.files.length + item.mediaCount;
  return <ChatMessage from="user" name={"Queued prompt " + number} className="queued-message">
    <ChatBubble className="message-bubble queued-bubble">
      {item.text && <p className="preserve-lines">{item.text}</p>}
      {attachments > 0 && <span className="attachment-pill"><Paperclip aria-hidden />{count(attachments, "attachment")}</span>}
    </ChatBubble>
    <ChatMeta className="queued-message-meta">
      <span><Clock3 aria-hidden />Queued</span>
      <Button type="button" variant="ghost" size="icon-xs" aria-label={"Edit queued prompt " + number} title="Edit queued prompt"
        disabled={busy || Boolean(action)} onClick={() => onEdit(item)}><Pencil aria-hidden /></Button>
      <Button type="button" variant="ghost" size="icon-xs" aria-label={"Withdraw queued prompt " + number} title="Withdraw queued prompt"
        disabled={Boolean(action)} onClick={() => onWithdraw(item.id)}><X aria-hidden /></Button>
    </ChatMeta>
  </ChatMessage>;
}

export function DeskControls({
  id, title, settings, activity, queue, queueRevision, busy, onEdit, onWithdraw, onUnauthorized, activityStatus, children,
}) {
  const [controls, setControls] = useState();
  const [queuePage, setQueuePage] = useState(null);
  const [modelsOpen, setModelsOpen] = useState(false);
  const [pagination, setPagination] = useState(null);
  const [recheck, setRecheck] = useState(0);
  const [refreshQueue, setRefreshQueue] = useState(0);
  const [action, setAction] = useState("");
  const [error, setError] = useState("");
  const [chosenModel, setChosenModel] = useState(null);
  const [interruptedTurn, setInterruptedTurn] = useState(null);
  const note = useId();
  const queueScroll = useRef(null);
  const root = chatPath(id);
  const savedModel = settings?.model ?? activity?.model;
  const currentModel = chosenModel?.previous === savedModel ? chosenModel?.value ?? savedModel : savedModel;
  const turnEffort = activity?.model === currentModel ? activity?.reasoningEffort : undefined;
  const effort = (currentModel === savedModel ? settings?.reasoningEffort : undefined) ?? turnEffort;
  const thinking = thinkingLabel(effort);
  const modelStatus = (currentModel ?? "Model unavailable") + " · Thinking level " + thinking.toLowerCase();
  const listed = controls?.models.some((model) => model.id === currentModel);
  const pending = queue?.pending ?? 0;
  const oldestAt = queue?.oldestAt;
  const pages = pagination && pagination.oldestAt === oldestAt ? pagination.cursors : firstQueuePage;
  const cursor = pages.at(-1);
  const pageKey = JSON.stringify([id, oldestAt, cursor]);
  const queueItems = queuePage?.key === pageKey ? queuePage : null;
  const lastPromptId = queueItems?.items.at(-1)?.id;

  useEffect(() => {
    const viewport = queueScroll.current;
    if (!cursor && lastPromptId && viewport) viewport.scrollTop = viewport.scrollHeight;
  }, [cursor, lastPromptId]);

  useEffect(() => {
    if (!modelsOpen) return;
    const controller = new AbortController();
    setControls(undefined);
    api(root + "/controls", { signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted) setControls(data);
    }).catch((problem) => {
      if (controller.signal.aborted) return;
      if (problem.status === 401) onUnauthorized();
      else setControls({ connected: false, models: [], message: problem.message });
    });
    return () => controller.abort();
  }, [root, onUnauthorized, modelsOpen, recheck, activity?.turnId]);

  useEffect(() => {
    if (!pending) {
      setQueuePage(null);
      return;
    }
    const controller = new AbortController();
    const path = root + "/queue" + (cursor ? "?cursor=" + encodeURIComponent(cursor) : "");
    api(path, { signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted) setQueuePage({ ...data, key: pageKey });
    }).catch((problem) => {
      if (controller.signal.aborted) return;
      if (problem.status === 401) onUnauthorized();
      else setQueuePage({ items: [], error: problem.message, key: pageKey });
    });
    return () => controller.abort();
  }, [root, onUnauthorized, pending, cursor, pageKey, queueRevision, refreshQueue]);

  function movePage(next) {
    setPagination({ oldestAt, cursors: next ? [...pages, next] : pages.slice(0, -1) });
  }

  async function update(next, route, body, apply) {
    if (action) return;
    setAction(next);
    setError("");
    try {
      apply(await api(root + route, { method: "POST", body }));
    } catch (problem) {
      if (problem.status === 401) onUnauthorized();
      else setError(problem.message);
      if (route === "/queue") setRefreshQueue((value) => value + 1);
    } finally {
      setAction("");
    }
  }

  function withdraw(id) {
    void update(id, "/queue", { type: "cancel", id }, () => {
      setQueuePage((previous) => previous && { ...previous, items: previous.items.filter((item) => item.id !== id) });
      setRefreshQueue((value) => value + 1);
      onWithdraw(id);
    });
  }

  return <div className="desk-bottom panel-scroll">
    {pending > 0 && <section className="desk-queue" aria-label={count(pending, "queued prompt")}>
      <div ref={queueScroll} className="queue-list panel-scroll" tabIndex={0} aria-label="Queued messages">
        {!queueItems ? <p className="queue-note" role="status"><Spinner aria-hidden /> Loading queued prompts…</p> :
          queueItems.error ? <div className="queue-note">
            <p role="status">{queueItems.error}</p>
            <Button type="button" size="xs" variant="outline" onClick={() => setRefreshQueue((value) => value + 1)}>Retry</Button>
          </div> :
          !queueItems.items.length ? <p className="queue-note" role="status">No prompts are waiting.</p> :
          <ul>{queueItems.items.map((item, index) => <li key={item.id}>
            <QueuedMessage item={item} number={index + 1} busy={busy} action={action} onEdit={onEdit} onWithdraw={withdraw} />
          </li>)}</ul>}
        {queueItems && (cursor || queueItems.nextCursor) && <div className="action-group" aria-label="Queue pages">
          {cursor && <Button type="button" variant="ghost" size="xs" onClick={() => movePage(null)}>Previous</Button>}
          {queueItems.nextCursor && <Button type="button" variant="ghost" size="xs" onClick={() => movePage(queueItems.nextCursor)}>Next prompts</Button>}
        </div>}
      </div>
    </section>}
    {children}
    <div className="desk-control-bar">
      <ControlPopover label={"Choose model for " + title + ". " + modelStatus} title={modelStatus} className="model-toggle"
        trigger={<><span className="model-name">{currentModel ?? "Model"}</span>
          <span className="model-effort">{effort ? thinking : "—"}</span><ChevronUp aria-hidden /></>}
        onOpenChange={(open) => { setModelsOpen(open); if (open) setError(""); }}>
        <div className="desk-model-options">
          <Select value={currentModel ?? ""} aria-label={"Model for " + title} aria-describedby={note}
            disabled={Boolean(action) || !controls?.models.length}
            onChange={(event) => void update("model", "/controls", { type: "model", model: event.target.value },
              ({ model }) => setChosenModel({ value: model, previous: savedModel }))}>
            {!listed && <option value={currentModel ?? ""} disabled>{currentModel ?? "Choose a model"}</option>}
            {controls?.models.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
          </Select>
          <dl className="desk-thinking-level">
            <dt>Thinking level</dt><dd>{thinking}</dd>
          </dl>
          <div className="desk-control-help">
            <p id={note}>{controls?.message ?? (controls ? "Model changes apply to future turns." : "Checking available models…")}</p>
            {controls?.message && <Button type="button" variant="ghost" size="xs"
              onClick={() => setRecheck((value) => value + 1)}>Check again</Button>}
          </div>
          {error && <p className="inline-error" role="alert">{error}</p>}
        </div>
      </ControlPopover>
      {error && !modelsOpen ? <p className="desk-toolbar-error inline-error" role="alert" title={error}>{error}</p> : activityStatus}
      <div className="desk-turn-actions">
        {pending > 0 && !activity?.turnId &&
          <Button type="button" variant="outline" size="icon-xs" loading={queue?.dispatch === "starting" || action === "resume"}
            disabled={Boolean(action) || queue?.dispatch === "starting"} aria-label="Resume queued prompts" title="Resume queued prompts"
            onClick={() => void update("resume", "/queue", { type: "resume" }, () => {})}>
            <Play aria-hidden />
          </Button>}
        {pending > 0 && ["owned", "unavailable"].includes(queue?.dispatch) &&
          <Button asChild variant="ghost" size="icon-xs">
            <a href={"codex://threads/" + encodeURIComponent(id)} title="Open in Codex" aria-label="Open in Codex"><ArrowUpRight aria-hidden /></a>
          </Button>}
        {activity?.turnId && <Button type="button" variant="outline" size="icon-xs" className="stop-reply" aria-label="Stop reply"
          title={interruptedTurn === activity.turnId ? "Stopping…" : "Stop reply"} disabled={Boolean(action) || interruptedTurn === activity.turnId}
          onClick={() => void update("stop", "/controls", { type: "interrupt", turnId: activity.turnId },
            () => setInterruptedTurn(activity.turnId))}>
          <Square aria-hidden />
        </Button>}
      </div>
    </div>
  </div>;
}
