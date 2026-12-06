import React, { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Columns2, LayoutGrid, Maximize, Minimize, Plus, Rows2, Search, Settings2 } from "lucide-react";
import { Button } from "@/components/glass/button";
import { Input } from "@/components/glass/input";
import { OfficeDialog } from "@/components/glass/office-dialog";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/glass/resizable";
import { Select } from "@/components/glass/select";
import { Spinner } from "@/components/glass/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/glass/tabs";
import { DeskWindow } from "@/components/agent-desk";
import { count } from "@/lib/office";
import { arrangements } from "@/lib/workspace-state";
import { dividerWidth, minimumPaneBounds, minPaneHeight, minPaneWidth, paneEdges, presetTree } from "@/lib/workspace-layout";
import { useWorkspaceFeed } from "@/hooks/use-desk-feed";

const arrangementIcons = { columns: Columns2, rows: Rows2, grid: LayoutGrid };
const paneDragType = "application/x-agent-hub-pane";

function paneDropEdge(event) {
  const rect = event.currentTarget.getBoundingClientRect();
  const x = (event.clientX - rect.left) / rect.width;
  const y = (event.clientY - rect.top) / rect.height;
  const edges = [["left", x], ["right", 1 - x], ["top", y], ["bottom", 1 - y]];
  const [edge, distance] = edges.reduce((nearest, item) => item[1] < nearest[1] ? item : nearest);
  return distance < 0.28 ? edge : "center";
}

function DockPane({ id, content, drag }) {
  const eligible = drag.id && drag.id !== id;
  const preview = eligible && drag.target?.id === id ? drag.target.edge : undefined;
  return <div className="dock-pane" data-dock-pane={id} data-drop-edge={preview}
    onDragOver={(event) => {
      if (!eligible || !event.dataTransfer.types.includes(paneDragType)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      drag.preview(id, paneDropEdge(event));
    }}
    onDragLeave={(event) => {
      if (eligible && !event.currentTarget.contains(event.relatedTarget)) drag.clearPreview(id);
    }}
    onDrop={(event) => {
      if (!eligible || event.dataTransfer.getData(paneDragType) !== drag.id) return;
      event.preventDefault();
      drag.place(id, paneDropEdge(event));
    }}>{content}</div>;
}

function DockTree({ node, panes, workspace, saveSplit, drag }) {
  const group = useRef(null);
  const saved = workspace.splits[node.id];
  useLayoutEffect(() => {
    const current = group.current?.getLayout();
    if (!current || !saved) return;
    const ids = Object.keys(current);
    if (ids.length === Object.keys(saved).length && ids.every((id) => Number.isFinite(saved[id]) && saved[id] > 0) &&
        ids.some((id) => Math.abs(current[id] - saved[id]) > 0.01)) {
      group.current.setLayout(saved);
    }
  }, [saved]);

  if (typeof node === "string") return <DockPane id={node} content={panes.get(node)} drag={drag} />;
  const { axis, id, children } = node;
  const ids = children.map((child) => typeof child === "string" ? child : child.id);
  const defaultLayout = saved && Object.keys(saved).length === ids.length &&
    ids.every((key) => Number.isFinite(saved[key]) && saved[key] > 0) ? saved : undefined;
  return <ResizablePanelGroup key={id + ":" + ids.join(",")} id={id} orientation={axis} defaultLayout={defaultLayout} groupRef={group}
    onLayoutChanged={(layout, { isUserInteraction }) => { if (isUserInteraction) saveSplit(id, layout); }}>
    {children.map((child, index) => {
      const size = minimumPaneBounds(child);
      return <Fragment key={ids[index]}>
        {index > 0 && <ResizableHandle aria-label={axis === "horizontal" ? "Resize adjacent chats" : "Resize chat rows"} />}
        <ResizablePanel id={ids[index]} minSize={(axis === "horizontal" ? size.width : size.height) + "rem"}>
          <DockTree node={child} panes={panes} workspace={workspace} saveSplit={saveSplit} drag={drag} />
        </ResizablePanel>
      </Fragment>;
    })}
  </ResizablePanelGroup>;
}

function DockLayout({ panes, workspace, expanded, focusedChat, visibleTree, drag, saveSplit }) {
  const tiled = !workspace.tree && workspace.arrangement === "grid";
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

  const fittingRows = Math.min(fit.rows, Math.ceil(panes.size / fit.columns));
  const columns = expanded ? Math.min(fit.columns, Math.ceil(panes.size / fittingRows)) : 2;
  const tree = useMemo(() => workspace.tree ?? presetTree(workspace.chatIds, workspace.arrangement, columns),
    [workspace.tree, workspace.chatIds, workspace.arrangement, columns]);
  useLayoutEffect(() => { visibleTree.current = tree; }, [tree, visibleTree]);
  const bounds = minimumPaneBounds(tree);

  return <div ref={scroll} className="dock-scroll panel-scroll" aria-label="Docked chats" tabIndex={focusedChat ? -1 : 0}>
    <div className="dock-canvas" style={{
      "--dock-min-width": bounds.width + "rem", "--dock-min-height": bounds.height + "rem", "--dock-divider": dividerWidth + "rem",
    }}>
      <DockTree node={tree} panes={panes} workspace={workspace} saveSplit={saveSplit} drag={drag} />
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

function MovePaneDialog({ chat, workspace, workspaces, neighbors, onClose, onMove }) {
  const [destination, setDestination] = useState(neighbors.length ? workspace.id : workspaces.find(({ id }) => id !== workspace.id)?.id ?? workspace.id);
  const [neighbor, setNeighbor] = useState(neighbors[0]?.id ?? "");
  const [edge, setEdge] = useState("center");
  const local = destination === workspace.id;
  return <OfficeDialog title={"Move " + chat.title} onClose={onClose} className="manage-dialog">
    <form className="workspace-form" onSubmit={(event) => {
      event.preventDefault();
      onMove(destination, neighbor, edge);
    }}>
      <label htmlFor="pane-destination">Workspace</label>
      <Select id="pane-destination" value={destination} onChange={(event) => setDestination(event.target.value)}>
        {workspaces.map(({ id, name }) => <option key={id} value={id} disabled={id === workspace.id && !neighbors.length}>{name}</option>)}
      </Select>
      {local && <>
        <label htmlFor="pane-position">Position</label>
        <div className="pane-placement">
          <Select id="pane-position" value={edge} onChange={(event) => setEdge(event.target.value)}>
            {Object.entries(paneEdges).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
          <Select aria-label="Other chat" value={neighbor} onChange={(event) => setNeighbor(event.target.value)}>
            {neighbors.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
          </Select>
        </div>
      </>}
      <div className="action-group"><Button type="submit" disabled={local && !neighbor}>Move chat</Button></div>
    </form>
  </OfficeDialog>;
}

export function Workspace({ rooms, state, screen, active, canViewReply, onReplyViewed, onTagChange, onUnauthorized }) {
  const [modal, setModal] = useState(null);
  const [moving, setMoving] = useState(null);
  const [dragging, setDragging] = useState(null);
  const [dropTarget, setDropTarget] = useState(null);
  const visibleTree = useRef(null);
  const tabs = useRef(null);
  const workspace = state.active;
  const { expanded, focusedChat, setFocusedChat, toggle } = screen;
  const allChats = useMemo(() => rooms.flatMap((room) => room.chats.map((chat) => ({ chat, room }))), [rooms]);
  const lookup = useMemo(() => new Map(allChats.map((entry) => [entry.chat.id, entry])), [allChats]);
  const docked = workspace?.chatIds;
  const opened = useMemo(() => docked?.filter((id) => lookup.has(id)) ?? [], [docked, lookup]);
  const feed = useWorkspaceFeed(active ? opened : [], onUnauthorized);

  useEffect(() => {
    if (active) return;
    setModal(null);
    setMoving(null);
    setDragging(null);
    setDropTarget(null);
  }, [active]);
  useEffect(() => {
    if (focusedChat && !opened.includes(focusedChat)) setFocusedChat(null);
  }, [focusedChat, opened, setFocusedChat]);
  useEffect(() => {
    tabs.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [workspace?.id]);

  if (!workspace) return <TabsContent value="workspaces" className="workspace dock-workspace">
    <div className="workspace-empty">
      {state.error ? <>
        <p role="alert">{state.error}</p>
        <Button type="button" size="sm" variant="outline" onClick={() => state.refresh()}>Retry</Button>
      </> : <p className="queue-note" role="status"><Spinner aria-hidden /> Loading workspaces…</p>}
    </div>
  </TabsContent>;

  function endDrag() {
    setDragging(null);
    setDropTarget(null);
  }

  function preview(id, edge) {
    setDropTarget((current) => current?.id === id && current?.edge === edge ? current : { id, edge });
  }

  function clearPreview(id) {
    setDropTarget((current) => current?.id === id ? null : current);
  }

  function chooseWorkspace(id) {
    setFocusedChat(null);
    state.select(id);
  }

  function movePane(id, destination, neighbor, edge) {
    if (destination === workspace.id) state.place(id, neighbor, edge, visibleTree.current);
    else {
      setFocusedChat(null);
      state.transfer(id, destination);
    }
    setMoving(null);
    endDrag();
  }

  const drag = { id: dragging, target: dropTarget, preview, clearPreview,
    place: (neighbor, edge) => movePane(dragging, workspace.id, neighbor, edge) };
  const paneEntries = workspace.chatIds.map((id) => lookup.get(id)?.chat ?? { id, title: "Unavailable chat" });
  const canMove = paneEntries.length > 1 || state.workspaces.length > 1;
  const panes = new Map(workspace.chatIds.map((id) => {
    const entry = lookup.get(id);
    const dragHandle = canMove ? {
      draggable: true,
      onClick: () => setMoving(id),
      onDragStart: (event) => {
        event.dataTransfer.setData(paneDragType, id);
        event.dataTransfer.effectAllowed = "move";
        setDragging(id);
      },
      onDragEnd: endDrag,
    } : undefined;
    return [id, entry
      ? <DeskWindow chat={entry.chat} room={entry.room} deskFeed={feed(id)}
        onUnauthorized={onUnauthorized} onClose={() => state.undock(id)} onTagChange={onTagChange}
        canViewReply={canViewReply && !modal && !moving && (!focusedChat || id === focusedChat)} onReplyViewed={onReplyViewed}
        maximized={id === focusedChat} onToggleMaximized={() => setFocusedChat(id === focusedChat ? null : id)} moveHandle={dragHandle} />
      : <div className="workspace-empty"><p>This chat is unavailable.</p><Button type="button" variant="ghost"
        onClick={() => state.undock(id)}>Undock</Button></div>];
  }));
  const movingChat = paneEntries.find(({ id }) => id === moving);
  return <TabsContent value="workspaces" className="workspace dock-workspace" tabIndex={focusedChat ? -1 : 0}>
    <Tabs value={workspace.id} onValueChange={chooseWorkspace} className="saved-workspaces">
      <div className="workspace-tabbar">
        <TabsList ref={tabs} variant="plain" className="saved-workspace-tabs panel-scroll" aria-label="Saved workspaces">
          {state.workspaces.map(({ id, name, chatIds }) => <TabsTrigger key={id} value={id} title={name}
            className="saved-workspace-tab" data-pane-target={dropTarget?.edge === "tab" && dropTarget.id === id || undefined}
            onDragOver={(event) => {
              if (!dragging || id === workspace.id || !event.dataTransfer.types.includes(paneDragType)) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              preview(id, "tab");
            }}
            onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) clearPreview(id); }}
            onDrop={(event) => {
              if (!dragging || id === workspace.id || event.dataTransfer.getData(paneDragType) !== dragging) return;
              event.preventDefault();
              movePane(dragging, id);
            }}>
            <span className="workspace-tab-name">{name}</span><span className="workspace-tab-count" aria-hidden>{chatIds.length}</span>
          </TabsTrigger>)}
        </TabsList>
        <div className="action-group workspace-tab-actions">
          <Button type="button" size="icon-sm" variant="ghost" title="New workspace" aria-label="New workspace" onClick={() => setModal("new")}><Plus /></Button>
          <Button type="button" size="icon-sm" variant="ghost" title="Workspace settings" aria-label="Workspace settings" onClick={() => setModal("rename")}><Settings2 /></Button>
        </div>
      </div>
      <TabsContent value={workspace.id} className="saved-workspace-content" tabIndex={focusedChat ? -1 : 0}>
        <header className="workspace-title dock-title">
          <div className="min-w-0"><h1 id="dock-workspace-heading" tabIndex={-1} className="sr-only">{workspace.name}</h1>
            <p>{count(panes.size, "docked chat")}</p></div>
          <div className="dock-toolbar">
            <div className="arrangement-picker" role="group" aria-label="Arrange chats">
              {Object.entries(arrangements).map(([value, label]) => {
                const Icon = arrangementIcons[value];
                const selected = !workspace.tree && workspace.arrangement === value;
                return <Button type="button" size="icon-sm" variant={selected ? "tinted" : "ghost"}
                  key={value} title={label} aria-label={label} aria-pressed={selected}
                  onClick={() => state.change((current) => ({ ...current, arrangement: value, tree: null }))}><Icon /></Button>;
              })}
            </div>
            <Button type="button" size="sm" variant="tinted" onClick={() => setModal("add")} disabled={!allChats.length}><Plus /> Add chat</Button>
            <Button type="button" size="sm" variant="outline" onClick={toggle}>
              {expanded ? <Minimize aria-hidden /> : <Maximize aria-hidden />}
              {expanded ? "Exit full screen" : "Full screen"}
            </Button>
          </div>
        </header>
        {state.error && <p className="workspace-notice inline-error" role="alert">{state.error}</p>}
        {active && (panes.size ? <DockLayout key={workspace.id + workspace.arrangement} panes={panes} workspace={workspace}
          expanded={expanded} focusedChat={focusedChat} visibleTree={visibleTree} drag={drag}
          saveSplit={(group, layout) => state.change((current) => ({ ...current, splits: { ...current.splits, [group]: layout } }), workspace.id)} />
          : <div className="workspace-empty"><LayoutGrid aria-hidden /><h2>No docked chats</h2>
            <p>Add chats here or dock them from the office.</p></div>)}
      </TabsContent>
    </Tabs>
    {modal === "add" && <ChatPicker allChats={allChats} docked={workspace.chatIds} onAdd={state.dock} onClose={() => setModal(null)} />}
    {(modal === "new" || modal === "rename") && <WorkspaceSettings state={state} mode={modal} onClose={() => setModal(null)} />}
    {movingChat && <MovePaneDialog chat={movingChat} workspace={workspace} workspaces={state.workspaces}
      neighbors={paneEntries.filter(({ id }) => id !== moving)} onClose={() => setMoving(null)}
      onMove={(destination, neighbor, edge) => movePane(moving, destination, neighbor, edge)} />}
  </TabsContent>;
}
