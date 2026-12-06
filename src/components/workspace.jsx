import React, { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Columns2, LayoutGrid, Maximize, Minimize, Plus, Rows2, Search, Settings2 } from "lucide-react";
import { Button } from "@/components/glass/button";
import { Input } from "@/components/glass/input";
import { OfficeDialog } from "@/components/glass/office-dialog";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/glass/resizable";
import { Select } from "@/components/glass/select";
import { TabsContent } from "@/components/glass/tabs";
import { DeskWindow } from "@/components/agent-desk";
import { count } from "@/lib/office";
import { arrangements } from "@/lib/workspaces";
import { useWorkspaceFeed } from "@/hooks/use-desk-feed";

const arrangementIcons = { columns: Columns2, rows: Rows2, grid: LayoutGrid };
const minPaneWidth = 17;
const minPaneHeight = 21;
const dividerWidth = 0.65;

function LayoutGroup({ axis, group, panes, workspace, saveSplit }) {
  if (panes.length === 1) return panes[0].content;
  const ids = panes.map(({ id }) => id);
  const saved = workspace.splits[group];
  const defaultLayout = saved && Object.keys(saved).length === ids.length &&
    ids.every((id) => Number.isFinite(saved[id]) && saved[id] > 0) ? saved : undefined;
  return <ResizablePanelGroup key={group + ":" + ids.join(",")} id={group} orientation={axis} defaultLayout={defaultLayout}
    onLayoutChanged={(layout, { isUserInteraction }) => { if (isUserInteraction) saveSplit(group, layout); }}>
    {panes.map(({ id, content }, index) => <Fragment key={id}>
      {index > 0 && <ResizableHandle aria-label={axis === "horizontal" ? "Resize adjacent chats" : "Resize chat rows"} />}
      <ResizablePanel id={id} minSize={(axis === "horizontal" ? minPaneWidth : minPaneHeight) + "rem"}>{content}</ResizablePanel>
    </Fragment>)}
  </ResizablePanelGroup>;
}

function DockLayout({ panes, workspace, expanded, focusedChat, saveSplit }) {
  const stacked = workspace.arrangement === "rows";
  const tiled = workspace.arrangement === "grid";
  const scroll = useRef(null);
  const [fit, setFit] = useState({ columns: 2, rows: 1 });
  useLayoutEffect(() => {
    if (!expanded || !tiled || focusedChat) return;
    const element = scroll.current;
    function measure() {
      const style = getComputedStyle(element);
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
      const width = element.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
      const height = element.clientHeight - Number.parseFloat(style.paddingTop) - Number.parseFloat(style.paddingBottom);
      const columns = Math.max(1, Math.floor((width / rem + dividerWidth) / (minPaneWidth + dividerWidth)));
      const rows = Math.max(1, Math.floor((height / rem + dividerWidth) / (minPaneHeight + dividerWidth)));
      setFit((previous) => previous.columns === columns && previous.rows === rows ? previous : { columns, rows });
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [expanded, tiled, focusedChat]);

  const rowsNeeded = Math.ceil(panes.length / fit.columns);
  const fittingRows = Math.min(fit.rows, rowsNeeded);
  // Balance the columns when every row fits on screen.
  const gridColumns = expanded ? Math.min(fit.columns, Math.ceil(panes.length / fittingRows)) : 2;
  const columns = tiled ? Math.min(panes.length, gridColumns) : stacked ? 1 : panes.length;
  const gridKey = columns === 2 ? "grid" : "grid-" + columns;
  const rows = tiled ? Array.from({ length: Math.ceil(panes.length / columns) }, (_, index) => {
    const id = "row-" + index;
    const group = columns === 2 ? id : gridKey + "-" + id;
    return { id, content: <LayoutGroup axis="horizontal" group={group} panes={panes.slice(index * columns, (index + 1) * columns)}
      workspace={workspace} saveSplit={saveSplit} /> };
  }) : panes;
  const numRows = stacked || tiled ? rows.length : 1;
  return <div ref={scroll} className="dock-scroll panel-scroll" aria-label="Docked chats" tabIndex={focusedChat ? -1 : 0}>
    <div className="dock-canvas" style={{
      "--dock-columns": columns, "--dock-rows": numRows, "--dock-pane-width": minPaneWidth + "rem",
      "--dock-pane-height": minPaneHeight + "rem", "--dock-divider": dividerWidth + "rem",
    }}>
      <LayoutGroup axis={stacked || tiled ? "vertical" : "horizontal"}
        group={tiled ? gridKey : workspace.arrangement} panes={rows} workspace={workspace} saveSplit={saveSplit} />
    </div>
  </div>;
}

function ChatPicker({ allChats, docked, onAdd, onClose }) {
  const [query, setQuery] = useState("");
  const search = query.trim().toLowerCase();
  const found = allChats.filter(({ chat, room }) =>
    !docked.includes(chat.id) && (room.roomName + " " + chat.title).toLowerCase().includes(search));
  return <OfficeDialog title="Add a chat" onClose={onClose} className="manage-dialog chat-picker">
    <div className="add-chat-search">
      <Search aria-hidden />
      <Input type="search" autoFocus aria-label="Find a chat to dock" placeholder="Find a chat to dock"
        value={query} onChange={(event) => setQuery(event.target.value)} />
    </div>
    <div className="chat-picker-list panel-scroll">
      {found.map(({ chat, room }) => <Button key={chat.id} className="add-chat-row" type="button" size="sm"
        variant="ghost" onClick={() => { onAdd(chat.id); onClose(); }}>
        <span><strong>{chat.title}</strong><small>{room.roomName}</small></span><Plus aria-hidden />
      </Button>)}
      {!found.length && <p className="secondary-text">{search ? "No matching chats." : "All available chats are docked."}</p>}
    </div>
  </OfficeDialog>;
}

function WorkspaceSettings({ state, mode, onClose }) {
  const [name, setName] = useState(mode === "rename" ? state.active.name : "");
  return <OfficeDialog title={mode === "rename" ? "Workspace settings" : "New workspace"} onClose={onClose} className="manage-dialog">
    <form className="workspace-form" onSubmit={(event) => {
      event.preventDefault();
      if (!name.trim()) return;
      if (mode === "rename") state.change((current) => ({ ...current, name: name.trim() }));
      else state.create(name.trim());
      onClose();
    }}>
      <label htmlFor="workspace-name">Workspace name</label>
      <Input id="workspace-name" autoFocus value={name} maxLength={60} required onChange={(event) => setName(event.target.value)} />
      <div className="action-group">
        {mode === "rename" && state.workspaces.length > 1 && <Button type="button" variant="ghost"
          onClick={() => { state.remove(); onClose(); }}>Remove layout</Button>}
        <Button type="submit" disabled={!name.trim()}>{mode === "rename" ? "Save name" : "Create workspace"}</Button>
      </div>
    </form>
  </OfficeDialog>;
}

export function Workspace({ rooms, state, screen, token, active, canViewReply, onReplyViewed, onTagChange, onUnlock, onUnauthorized }) {
  const [modal, setModal] = useState(null);
  const workspace = state.active;
  const { expanded, focusedChat, setFocusedChat, toggle } = screen;
  const allChats = useMemo(() => rooms.flatMap((room) => room.chats.map((chat) => ({ chat, room }))), [rooms]);
  const lookup = useMemo(() => new Map(allChats.map((entry) => [entry.chat.id, entry])), [allChats]);
  const opened = useMemo(() => workspace.chatIds.filter((id) => lookup.has(id)), [workspace.chatIds, lookup]);
  const feed = useWorkspaceFeed(active ? opened : [], token, onUnauthorized);
  useEffect(() => { if (!active) setModal(null); }, [active]);
  useEffect(() => {
    if (focusedChat && !opened.includes(focusedChat)) setFocusedChat(null);
  }, [focusedChat, opened, setFocusedChat]);
  const panes = workspace.chatIds.map((id, index) => {
    const entry = lookup.get(id);
    return { id, content: entry
      ? <DeskWindow chat={entry.chat} room={entry.room} token={token} deskFeed={feed(id)} onUnlock={onUnlock}
        onUnauthorized={onUnauthorized} onClose={() => state.undock(id)} onTagChange={onTagChange}
        canViewReply={canViewReply && !modal && (!focusedChat || id === focusedChat)} onReplyViewed={onReplyViewed}
        maximized={id === focusedChat} onToggleMaximized={() => setFocusedChat(id === focusedChat ? null : id)}
        onBefore={index > 0 ? () => state.order(id, -1) : undefined}
        onAfter={index < workspace.chatIds.length - 1 ? () => state.order(id, 1) : undefined} />
      : <div className="workspace-empty"><p>This chat is unavailable.</p><Button type="button" variant="ghost"
        onClick={() => state.undock(id)}>Undock</Button></div> };
  });
  return <TabsContent value="workspaces" className="workspace dock-workspace" tabIndex={focusedChat ? -1 : 0}>
    <header className="workspace-title dock-title">
      <div className="min-w-0"><h1 id="dock-workspace-heading" tabIndex={-1} title={workspace.name}>{workspace.name}</h1>
        <p>{count(panes.length, "docked chat")}</p></div>
      <div className="dock-toolbar">
        <Select value={workspace.id} aria-label="Saved workspace" onChange={(event) => state.select(event.target.value)}>
          {state.workspaces.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
        </Select>
        <div className="action-group">
          <Button type="button" size="icon-sm" variant="ghost" title="New workspace" aria-label="New workspace" onClick={() => setModal("new")}><Plus /></Button>
          <Button type="button" size="icon-sm" variant="ghost" title="Workspace settings" aria-label="Workspace settings" onClick={() => setModal("rename")}><Settings2 /></Button>
        </div>
        <div className="arrangement-picker" role="group" aria-label="Arrange chats">
          {Object.entries(arrangements).map(([value, label]) => {
            const Icon = arrangementIcons[value];
            return <Button type="button" size="icon-sm" variant={workspace.arrangement === value ? "tinted" : "ghost"}
              key={value} title={label} aria-label={label} aria-pressed={workspace.arrangement === value}
              onClick={() => state.change((current) => ({ ...current, arrangement: value }))}><Icon /></Button>;
          })}
        </div>
        <Button type="button" size="sm" variant="tinted" onClick={() => setModal("add")} disabled={!allChats.length}><Plus /> Add chat</Button>
        <Button type="button" size="sm" variant="outline" onClick={toggle}>
          {expanded ? <Minimize aria-hidden /> : <Maximize aria-hidden />}
          {expanded ? "Exit full screen" : "Full screen"}
        </Button>
      </div>
    </header>
    {active && (panes.length ? <DockLayout key={workspace.id + workspace.arrangement} panes={panes} workspace={workspace}
      expanded={expanded} focusedChat={focusedChat}
      saveSplit={(group, layout) => state.change((current) => ({ ...current, splits: { ...current.splits, [group]: layout } }), workspace.id)} />
      : <div className="workspace-empty"><LayoutGrid aria-hidden /><h2>No docked chats</h2>
        <p>Add chats here or dock them from the office.</p></div>)}
    {modal === "add" && <ChatPicker allChats={allChats} docked={workspace.chatIds} onAdd={state.dock} onClose={() => setModal(null)} />}
    {(modal === "new" || modal === "rename") && <WorkspaceSettings state={state} mode={modal} onClose={() => setModal(null)} />}
  </TabsContent>;
}
