import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowRight, Bell, BellOff, Check, ChevronDown, Folder, Layers, LayoutGrid,
  MessageCircle, Moon, PanelLeftClose, PanelLeftOpen, Search, Settings2, Sun,
} from "lucide-react";
import { Badge } from "@/components/glass/badge";
import { Button } from "@/components/glass/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/glass/card";
import { Input } from "@/components/glass/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/glass/tabs";
import { AgentDesk, deskState, deskStateLabels } from "@/components/agent-desk";
import { ChatTagMark } from "@/components/chat-tag";
import { ManageOffice } from "@/components/manage-office";
import { Workspace } from "@/components/workspace";
import { count, officeRooms, readSetting, saveSetting, timeFormat, useOffice } from "@/lib/office";
import { useChatTags } from "@/lib/chat-tags";
import { useCompletions } from "@/lib/completions";
import { useWorkspaces } from "@/lib/workspaces";
import { useWorkspaceScreen } from "@/hooks/use-workspace-screen";
import "./styles.css";

const initialTheme = readSetting("agent-business-hub.appearance") ??
  (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
document.documentElement.classList.toggle("dark", initialTheme === "dark");

function FloorNavigation({ floors, rooms, floorId, onFloor, connection, dragging, onDrop, collapsed, onToggle }) {
  const [target, setTarget] = useState(null);
  const status = {
    connecting: "Connecting to Codex", ready: "Local Codex", unavailable: "Codex folder unavailable", offline: "Office disconnected",
  }[connection];
  const toggleLabel = collapsed ? "Expand sidebar" : "Collapse sidebar";
  return <aside id="office-sidebar" className="office-sidebar" aria-label="Office navigation">
    <div className="brand">
      <span className="brand-icon"><LayoutGrid aria-hidden /></span>
      <span className="sidebar-label brand-name" title="Agent Business Hub">Agent Business Hub</span>
    </div>
    <div className="floor-navigation">
      <div className="floor-heading">
        <h2 className="sidebar-label">Floors</h2>
        <Button type="button" variant="ghost" shape="rounded" size="icon-sm" className="sidebar-toggle"
          aria-label={toggleLabel} title={toggleLabel} aria-expanded={!collapsed} aria-controls="office-sidebar" onClick={onToggle}>
          <span className="sidebar-toggle-icons" aria-hidden>
            <PanelLeftClose className="sidebar-close-icon" />
            <PanelLeftOpen className="sidebar-open-icon" />
          </span>
        </Button>
      </div>
      <nav aria-label="Floors" className="floor-list panel-scroll">
        {floors.map(({ id, name }, index) => {
          const roomsHere = rooms.filter((room) => room.floorId === id).length;
          const roomCount = count(roomsHere, "room");
          return <Button key={id} type="button" size="sm" variant={floorId === id ? "tinted" : "ghost"}
            className="floor-link" aria-current={floorId === id ? "true" : undefined}
            aria-label={name + ", " + roomCount} title={collapsed ? name + " · " + roomCount : name}
            data-drop-target={target === id && Boolean(dragging)}
            onClick={() => onFloor(id)}
            onDragOver={(event) => { if (dragging) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; setTarget(id); } }}
            onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setTarget(null); }}
            onDrop={(event) => { if (dragging) { event.preventDefault(); setTarget(null); onDrop(id); } }}>
            <span className="floor-mark" aria-hidden>
              <Layers className="floor-icon" /><span className="floor-number">{index + 1}</span>
            </span>
            <span className="sidebar-label floor-name">{name}</span>
            <span className="sidebar-label floor-room-count">{roomsHere}</span>
          </Button>;
        })}
      </nav>
    </div>
    <footer className="connection-status" role="status" title={status}>
      <i className="status-dot" data-state={connection} aria-hidden /><span className="sidebar-label">{status}</span>
    </footer>
  </aside>;
}

function RoomCard({ room, editable, expanded, onExpand, onDesk, onDragStart, onDragEnd }) {
  const desks = expanded ? room.chats : room.chats.slice(0, 6);
  const active = room.chats.some(({ status }) => status === "working");
  const accent = [...room.id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 4;
  return (
    <article aria-label={room.roomName + " room"} data-room={room.id}>
      <Card material="solid" elevation="flat" size="sm" className="room-card" draggable={editable}
        onDragStart={(event) => onDragStart(event, room.id)} onDragEnd={onDragEnd}>
        <CardHeader className="room-card-heading">
          <span className="room-icon" data-active={active} data-accent={accent}><Folder aria-hidden /></span>
          <CardTitle title={room.roomName}>{room.roomName}</CardTitle>
          <Badge variant="secondary" className="room-count">{count(room.chats.length, "desk")}</Badge>
          {room.chats.length > 6 && <Button type="button" variant="ghost" size="icon-xs" className="room-expand"
            aria-label={(expanded ? "Collapse " : "Expand ") + room.roomName} title={expanded ? "Show fewer desks" : "Show all desks"}
            aria-expanded={expanded} aria-controls={"desks-" + room.id} onClick={onExpand}
            onDragStart={(event) => { event.preventDefault(); event.stopPropagation(); }}>
            <ChevronDown aria-hidden className={expanded ? "rotate-180" : undefined} />
          </Button>}
        </CardHeader>
        <CardContent className="room-desk-list" id={"desks-" + room.id}>
          {desks.map((chat) => <Button key={chat.id} type="button" variant="ghost" size="sm" shape="rounded"
            className="desk-link" data-chat={chat.id} onClick={() => onDesk(room.id, chat.id)}
            onKeyDown={(event) => {
              if (!event.repeat && event.key.toLowerCase() === "e") onDesk(room.id, chat.id);
            }}>
            <MessageCircle aria-hidden />
            <span className="desk-name" title={chat.title}>{chat.title}</span>
            <ChatTagMark tag={chat.colorTag} />
            <span className="desk-state"><i className="status-dot" data-state={deskState(chat)} />{deskStateLabels[deskState(chat)]}</span>
          </Button>)}
          {room.chats.length > 6 && <Button type="button" variant="ghost" size="sm" className="desk-expand"
            aria-expanded={expanded} onClick={onExpand}>
            <ChevronDown aria-hidden className={expanded ? "rotate-180" : undefined} />
            {expanded ? "Show fewer desks" : "Show all " + room.chats.length + " desks"}
          </Button>}
        </CardContent>
      </Card>
    </article>
  );
}

function FloorWorkspace({ rooms, floor, search, connection, editable, notice, onDesk, onDragStart, onDragEnd }) {
  const [filter, setFilter] = useState("all");
  const [expanded, setExpanded] = useState(new Set());
  const scroll = useRef(null);
  const query = search.trim().toLowerCase();
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = 0; }, [floor?.id, query, filter]);

  const visible = rooms.flatMap((room) => {
    if (!query && room.floorId !== floor?.id) return [];
    const matchesRoom = [room.name, room.roomName, room.path].some((value) => value.toLowerCase().includes(query));
    const chats = room.chats.filter((chat) => (filter === "all" || chat.status === "working") &&
      (matchesRoom || chat.title.toLowerCase().includes(query)));
    return chats.length ? [{ ...room, chats }] : [];
  });
  const chats = visible.flatMap((room) => room.chats);
  const running = chats.filter(({ status }) => status === "working").length;
  function toggle(roomId) {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(roomId)) next.delete(roomId); else next.add(roomId);
      return next;
    });
  }

  return <TabsContent value="office" forceMount className="workspace">
    <header className="workspace-title">
      <div><h1>{query ? "Search results" : floor?.name ?? "Office"}</h1>
        <p>{count(visible.length, "room")} · {count(chats.length, "desk")}{running > 0 && <> · <span className="working-text">{running} working</span></>}</p>
      </div>
      <Tabs value={filter} onValueChange={setFilter}>
        <TabsList aria-label="Filter desks">
          <TabsTrigger value="all">All desks</TabsTrigger>
          <TabsTrigger value="working">Working</TabsTrigger>
        </TabsList>
        <TabsContent value={filter} className="sr-only">{count(chats.length, "desk")} visible</TabsContent>
      </Tabs>
    </header>
    {notice && <p className={notice.error ? "workspace-notice inline-error" : "workspace-notice inline-success"} role="status">{notice.message}</p>}
    <div ref={scroll} className="workspace-scroll panel-scroll" aria-label="Project rooms" tabIndex={0}>
      {visible.length > 0 ? <div className="room-grid">
        {visible.map((room) => <RoomCard key={room.id} room={room} editable={editable}
          expanded={expanded.has(room.id)} onExpand={() => toggle(room.id)} onDesk={onDesk}
          onDragStart={onDragStart} onDragEnd={onDragEnd} />)}
      </div> : <div className="workspace-empty">
        <Folder aria-hidden />
        <h2>{connection === "connecting" ? "Reading Codex chats…" :
          connection === "offline" ? "Office disconnected" :
          connection === "unavailable" ? "Codex folder unavailable" :
          query || filter === "working" ? "No matching desks" : "No rooms on this floor"}</h2>
      </div>}
    </div>
  </TabsContent>;
}

function DoneWorkspace({ completions, onDesk }) {
  const { entries, sound, toggleSound, clear } = completions;
  return <TabsContent value="done" forceMount className="workspace">
    <header className="workspace-title">
      <div><h1>Done</h1><p>{count(entries.length, "unread reply")}</p></div>
      <div className="action-group">
        <Button type="button" variant="ghost" size="sm" aria-pressed={sound} onClick={toggleSound}>
          {sound ? <Bell /> : <BellOff />}{sound ? "Sound on" : "Sound off"}
        </Button>
        <Button type="button" variant="secondary" size="sm" disabled={!entries.length} onClick={clear}>Clear list</Button>
      </div>
    </header>
    <div className="workspace-scroll panel-scroll" aria-label="Unread completed chats" tabIndex={0}>
      {entries.length ? <ul className="completion-list">{entries.map((chat) => <li key={chat.id}>
        <Button type="button" variant="outline" shape="rounded" className="completion-row" onClick={() => onDesk(chat.projectId, chat.id)}>
          <span className="completion-icon"><Check aria-hidden /></span>
          <span className="completion-text"><strong><ChatTagMark tag={chat.colorTag} />{chat.title}</strong><span>{chat.roomName}</span></span>
          <time dateTime={new Date(chat.replyCompletedAt).toISOString()}>{timeFormat.format(chat.replyCompletedAt)}</time>
          <ArrowRight className="completion-arrow" aria-hidden />
        </Button>
      </li>)}</ul> : <div className="workspace-empty"><Check aria-hidden /><h2>No unread replies</h2>
        <p>New replies appear here when Codex finishes a turn.</p>
      </div>}
    </div>
  </TabsContent>;
}

function App() {
  const [theme, setTheme] = useState(initialTheme);
  const [tab, setTab] = useState(() => readSetting("agent-business-hub.view") === "workspaces" ? "workspaces" : "office");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => readSetting("agent-business-hub.sidebar") === "collapsed");
  const [floorId, setFloor] = useState("main");
  const [search, setSearch] = useState("");
  const [token, setToken] = useState("");
  const [desk, setDesk] = useState(null);
  const [manage, setManage] = useState(false);
  const [unlockingDesk, setUnlockingDesk] = useState(false);
  const [draggedRoom, setDraggedRoom] = useState(null);
  const [notice, setNotice] = useState(null);
  const searchInput = useRef(null);
  const doneTab = useRef(null);
  const onUnauthorized = useCallback(() => setToken(""), []);
  const { office, connection, saving, changeLayout, dragging } = useOffice(token, onUnauthorized);
  const workspaces = useWorkspaces();
  const workspaceScreen = useWorkspaceScreen(tab === "workspaces");
  const { expanded, focusedChat } = workspaceScreen;
  const { tags, setTag } = useChatTags();
  const rooms = useMemo(() => officeRooms(office, tags), [office, tags]);
  const completions = useCompletions(rooms, office?.available);
  const floors = office?.layout.floors ?? [];
  const floor = floors.find(({ id }) => id === floorId) ?? floors[0];
  const room = rooms.find(({ id }) => id === desk?.roomId);
  const chat = room?.chats.find(({ id }) => id === desk?.chatId);

  function changeTheme() {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.classList.toggle("dark", next === "dark");
    saveSetting("agent-business-hub.appearance", next);
    setTheme(next);
  }

  useEffect(() => saveSetting("agent-business-hub.view", tab), [tab]);
  useEffect(() => saveSetting("agent-business-hub.sidebar", sidebarCollapsed ? "collapsed" : "expanded"), [sidebarCollapsed]);

  useEffect(() => {
    function focusSearch(event) {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey || manage || desk || expanded || focusedChat ||
          event.target.closest("input, textarea, select, [contenteditable]")) return;
      event.preventDefault();
      setTab("office");
      searchInput.current?.focus();
    }
    document.addEventListener("keydown", focusSearch);
    return () => document.removeEventListener("keydown", focusSearch);
  }, [manage, desk, expanded, focusedChat]);

  async function onChange(action) {
    const layout = await changeLayout(action);
    if (layout && action.type === "add-floor") {
      setFloor(layout.floors.at(-1).id);
      setTab("office");
    }
    return layout;
  }

  function onFloor(id) {
    setTab("office");
    setFloor(id);
    setSearch("");
    setNotice(null);
  }

  function endDrag() {
    dragging.current = false;
    setDraggedRoom(null);
  }

  async function dropRoom(id) {
    const projectId = draggedRoom;
    endDrag();
    if (!projectId) return;
    try {
      if (await onChange({ type: "move-room", projectId, floorId: id })) setNotice({ message: "Room moved." });
    } catch (error) {
      setNotice({ error: true, message: error.message });
    }
  }

  const openDesk = (roomId, chatId) => setDesk({ roomId, chatId });
  const unlockDesk = () => { setUnlockingDesk(true); setManage(true); };
  const themeLabel = theme === "dark" ? "Switch to light mode" : "Switch to dark mode";
  return <>
    <a href={focusedChat ? "#dock-chat-" + focusedChat : expanded ? "#dock-workspace-heading" : "#workspace"}
      className="skip-link">{focusedChat ? "Skip to the chat" : expanded ? "Skip to the workspace" : "Skip to the office"}</a>
    <Tabs className="office-shell" value={tab} onValueChange={setTab}
      data-sidebar-collapsed={sidebarCollapsed || undefined}
      data-workspace-expanded={expanded || undefined} data-chat-maximized={Boolean(focusedChat) || undefined}>
      <FloorNavigation floors={floors} rooms={rooms} floorId={floor?.id} onFloor={onFloor}
        connection={connection} dragging={draggedRoom} onDrop={dropRoom}
        collapsed={sidebarCollapsed} onToggle={() => setSidebarCollapsed((previous) => !previous)} />
      <header className="workspace-toolbar" id="workspace">
        <div className="office-search">
          <Search aria-hidden />
          <Input ref={searchInput} type="search" aria-label="Find a project or chat" placeholder="Find a project or chat"
            value={search} onChange={(event) => { setSearch(event.target.value); setTab("office"); }} />
          <kbd aria-hidden>/</kbd>
        </div>
        <TabsList aria-label="Office views">
          <TabsTrigger value="office">Office</TabsTrigger>
          <TabsTrigger value="workspaces">Workspaces</TabsTrigger>
          <TabsTrigger ref={doneTab} value="done">Done ({completions.entries.length})</TabsTrigger>
        </TabsList>
        <div className="toolbar-actions">
          <Button type="button" variant="ghost" size="icon-sm" aria-label={themeLabel} title={themeLabel} onClick={changeTheme}>
            {theme === "dark" ? <Sun /> : <Moon />}
          </Button>
          <Button type="button" variant="outline" size="sm" aria-label="Manage office" title="Manage office"
            disabled={!office} onClick={() => { setUnlockingDesk(false); setManage(true); }}>
            <Settings2 /><span className="manage-label">Manage office</span>
          </Button>
        </div>
      </header>
      <FloorWorkspace rooms={rooms} floor={floor} search={search} connection={connection} editable={Boolean(token)}
        notice={notice} onDesk={openDesk} onDragEnd={endDrag}
        onDragStart={(event, id) => {
          if (!token) { event.preventDefault(); return; }
          dragging.current = true;
          setDraggedRoom(id);
          event.dataTransfer.setData("text/plain", id);
          event.dataTransfer.effectAllowed = "move";
        }} />
      <DoneWorkspace completions={completions} onDesk={openDesk} />
      <Workspace rooms={rooms} state={workspaces} screen={workspaceScreen} active={tab === "workspaces"} token={token}
        canViewReply={!desk && !manage} onReplyViewed={completions.markViewed} onTagChange={setTag}
        onUnlock={unlockDesk} onUnauthorized={onUnauthorized} />
    </Tabs>
    {chat && <AgentDesk key={chat.id} chat={chat} room={room} token={token} onUnauthorized={onUnauthorized} onTagChange={setTag}
      onClose={() => {
        setDesk(null);
        if (tab === "done" && document.activeElement === document.body) doneTab.current?.focus();
      }} onUnlock={unlockDesk} canViewReply={!manage} onReplyViewed={completions.markViewed}
      onDock={() => { workspaces.dock(chat.id); setDesk(null); setTab("workspaces"); }} />}
    {manage && <ManageOffice office={office} rooms={rooms} token={token} onClose={() => setManage(false)}
      saving={saving} onChange={onChange}
      onUnlock={(code) => { setToken(code); if (unlockingDesk) setManage(false); }} />}
  </>;
}

createRoot(document.getElementById("root")).render(<App />);
