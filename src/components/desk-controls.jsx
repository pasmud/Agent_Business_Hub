import React, { useEffect, useId, useState } from "react";
import { ArrowUpRight, ChevronDown, Pencil, Play, Square } from "lucide-react";
import { Button } from "@/components/glass/button";
import { Select } from "@/components/glass/select";
import { api, chatPath, count } from "@/lib/office";

export function DeskControls({ id, title, token, activity, queue, queueRevision, busy, onEdit, onWithdraw, onUnauthorized }) {
  const [controls, setControls] = useState();
  const [queueItems, setQueueItems] = useState(null);
  const [modelsOpen, setModelsOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [queuePages, setQueuePages] = useState([null]);
  const [recheck, setRecheck] = useState(0);
  const [refreshQueue, setRefreshQueue] = useState(0);
  const [action, setAction] = useState("");
  const [error, setError] = useState("");
  const [chosenModel, setChosenModel] = useState(null);
  const [interruptedTurn, setInterruptedTurn] = useState(null);
  const note = useId();
  const root = chatPath(id);
  const currentModel = chosenModel?.previous === activity?.model ? chosenModel?.value ?? activity?.model : activity?.model;
  const listed = controls?.models.some((model) => model.id === currentModel);
  const pending = queue?.pending ?? 0;
  const cursor = queuePages.at(-1);
  const showQueue = Boolean(pending || (queueOpen && queueItems?.items.length));

  useEffect(() => {
    if (!modelsOpen) return;
    const controller = new AbortController();
    setControls(undefined);
    api(root + "/controls", { token, signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted) setControls(data);
    }).catch((problem) => {
      if (controller.signal.aborted) return;
      if (problem.status === 401) onUnauthorized();
      else setControls({ connected: false, models: [], message: problem.message });
    });
    return () => controller.abort();
  }, [root, token, onUnauthorized, modelsOpen, recheck, activity?.turnId]);

  useEffect(() => {
    if (!queueOpen) return;
    const controller = new AbortController();
    const path = root + "/queue" + (cursor ? "?cursor=" + encodeURIComponent(cursor) : "");
    api(path, { token, signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted) setQueueItems(data);
    }).catch((problem) => {
      if (controller.signal.aborted) return;
      if (problem.status === 401) onUnauthorized();
      else setQueueItems({ items: [], error: problem.message });
    });
    return () => controller.abort();
  }, [root, token, onUnauthorized, queueOpen, pending, cursor, queueRevision, refreshQueue]);

  function movePage(next) {
    setQueueItems(null);
    setQueuePages((pages) => next ? [...pages, next] : pages.slice(0, -1));
  }

  async function update(next, route, body, apply) {
    if (action) return;
    setAction(next);
    setError("");
    try {
      apply(await api(root + route, { method: "POST", token, body }));
    } catch (problem) {
      if (problem.status === 401) onUnauthorized();
      else setError(problem.message);
      if (route === "/queue") setRefreshQueue((value) => value + 1);
    } finally {
      setAction("");
    }
  }

  return <div className="desk-controls">
    <div className="desk-control-bar">
      <Button type="button" variant={modelsOpen ? "tinted" : "ghost"} size="sm" className="model-toggle"
        aria-expanded={modelsOpen} aria-label={"Choose model for " + title}
        onClick={() => { setError(""); setModelsOpen(!modelsOpen); }}>
        <span>{currentModel ?? "Model"}</span><ChevronDown aria-hidden />
      </Button>
      {showQueue && <Button type="button" variant={queueOpen ? "tinted" : "ghost"} size="sm"
        aria-expanded={queueOpen} onClick={() => {
          setQueueItems(null);
          setQueuePages([null]);
          setQueueOpen(!queueOpen);
        }}>Queued {pending ? "(" + pending + ")" : ""}</Button>}
      {pending > 0 && !activity?.turnId &&
        <Button type="button" variant="outline" size="sm" loading={queue?.dispatch === "starting" || action === "resume"}
          disabled={Boolean(action) || queue?.dispatch === "starting"}
          onClick={() => void update("resume", "/queue", { type: "resume" }, () => {})}>
          <Play aria-hidden /> Resume queued prompts
        </Button>}
      {pending > 0 && ["owned", "unavailable"].includes(queue?.dispatch) &&
        <Button asChild variant="ghost" size="sm">
          <a href={"codex://threads/" + encodeURIComponent(id)}><ArrowUpRight aria-hidden /> Open in Codex</a>
        </Button>}
      {activity?.turnId && <Button type="button" variant="outline" size="sm" className="stop-reply"
        disabled={Boolean(action) || interruptedTurn === activity.turnId}
        onClick={() => void update("stop", "/controls", { type: "interrupt", turnId: activity.turnId },
          () => setInterruptedTurn(activity.turnId))}>
        <Square aria-hidden />{interruptedTurn === activity.turnId ? "Stopping…" : "Stop reply"}
      </Button>}
    </div>
    {modelsOpen && <div className="desk-control-section">
      <Select value={currentModel ?? ""} aria-label={"Model for " + title} aria-describedby={note}
        disabled={!controls?.connected || Boolean(action) || !controls.models.length}
        onChange={(event) => void update("model", "/controls", { type: "model", model: event.target.value },
          ({ model }) => setChosenModel({ value: model, previous: activity?.model }))}>
        {!listed && <option value={currentModel ?? ""} disabled>{currentModel ?? "Choose a model"}</option>}
        {controls?.models.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
      </Select>
      <div className="desk-control-help">
        <p id={note}>{controls?.message ?? (controls ? "Model changes apply to future turns." : "Checking the chat connection…")}</p>
        {controls?.message && <Button type="button" variant="ghost" size="sm"
          onClick={() => setRecheck((value) => value + 1)}>Check again</Button>}
      </div>
    </div>}
    {showQueue && queueOpen && <div className="desk-control-section panel-scroll queue-list">
      {!queueItems ? <p role="status">Loading queued prompts…</p> :
        queueItems.error ? <p role="status">{queueItems.error}</p> :
        !queueItems.items.length ? <p role="status">No prompts are waiting.</p> :
        <ul aria-label="Queued prompts">{queueItems.items.map((item, index) => <li key={item.id}>
          <span className="queued-prompt" title={item.text}>{item.text || count(item.files.length + item.mediaCount, "attachment")}</span>
          <Button type="button" variant="ghost" size="icon-xs" aria-label={"Edit queued prompt " + (index + 1)} title="Edit queued prompt"
            disabled={busy || Boolean(action)} onClick={() => onEdit(item)}><Pencil /></Button>
          <Button type="button" variant="ghost" size="icon-xs" aria-label={"Withdraw queued prompt " + (index + 1)} title="Withdraw queued prompt"
            disabled={Boolean(action)} onClick={() => void update(item.id, "/queue", { type: "cancel", id: item.id }, () => {
              setQueueItems((previous) => previous && { ...previous, items: previous.items.filter(({ id }) => id !== item.id) });
              setRefreshQueue((value) => value + 1);
              onWithdraw(item.id);
            })}><Square /></Button>
        </li>)}</ul>}
      {queueItems && (cursor || queueItems.nextCursor) && <div className="action-group" aria-label="Queue pages">
        {cursor && <Button type="button" variant="ghost" size="sm" onClick={() => movePage(null)}>Previous</Button>}
        {queueItems.nextCursor && <Button type="button" variant="ghost" size="sm" onClick={() => movePage(queueItems.nextCursor)}>Next prompts</Button>}
      </div>}
    </div>}
    {error && <p className="inline-error" role="alert">{error}</p>}
  </div>;
}
