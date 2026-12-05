const elements = {
  search: document.querySelector("#search"),
  manage: document.querySelector("#manage"),
  floorNav: document.querySelector("#floor-nav"),
  floorName: document.querySelector("#floor-name"),
  floorCount: document.querySelector("#floor-count"),
  rooms: document.querySelector("#rooms"),
  sourceLight: document.querySelector("#source-light"),
  sourceTitle: document.querySelector("#source-title"),
  sourceDetail: document.querySelector("#source-detail"),
  notice: document.querySelector("#notice"),
  desk: document.querySelector("#desk"),
  deskTitle: document.querySelector("#desk-title"),
  deskContext: document.querySelector("#desk-context"),
  deskDetail: document.querySelector("#desk-detail"),
  deskSession: document.querySelector("#desk-session"),
  deskFeedStatus: document.querySelector("#desk-feed-status"),
  deskMessages: document.querySelector("#desk-messages"),
  deskUnlock: document.querySelector("#desk-unlock"),
  deskForm: document.querySelector("#desk-prompt-form"),
  deskPrompt: document.querySelector("#desk-prompt"),
  deskSend: document.querySelector("#desk-send"),
  deskSendStatus: document.querySelector("#desk-send-status"),
  manager: document.querySelector("#manager"),
  managerNotice: document.querySelector("#manager-notice"),
  managerContent: document.querySelector("#manager-content"),
};

const statusLabels = { working: "Working", idle: "Idle", unknown: "State unknown", saved: "Saved" };
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const DESK_LIMIT = 6;
const expandedRooms = new Set();
let office;
let selectedFloor = "main";
let statusFilter = "all";
let adminCode = "";
let managedProject;
let openedDesk;
let deskGeneration = 0;
let transcriptRequest;
let transcriptSignature = "";
let unlockFromDesk = false;
const queuedRequests = new Set();
let draggedRoom;
let updatingLayout = false;
let pollInFlight = false;
let requestGeneration = 0;
let connectionFailed = false;

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function count(value, unit) {
  return value + " " + unit + (value === 1 ? "" : "s");
}

function roomFor(project) {
  const placement = office.layout.rooms[project.id];
  return {
    ...project,
    roomName: placement?.name ?? project.name,
    floorId: placement?.floorId ?? "main",
  };
}

function roomList() {
  return (office?.projects ?? []).map(roomFor);
}

function message(text, isError = false) {
  const notice = elements.manager.open ? elements.managerNotice : elements.notice;
  notice.textContent = text;
  notice.hidden = !text;
  notice.classList.toggle("is-error", isError);
}

async function request(path, options) {
  const response = await fetch(path, options);
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error ?? "The office could not complete that action.");
    error.status = response.status;
    throw error;
  }
  return data;
}

function drawDesk(chat) {
  const status = statusLabels[chat.status] ?? statusLabels.saved;
  return `<button type="button" class="desk-button ${chat.status}" data-chat="${escapeHtml(chat.id)}"
    title="${escapeHtml(chat.title)}" aria-label="${escapeHtml(chat.title + " · " + status)}">
    <span class="sprite ${chat.status}" aria-hidden="true"><i></i></span>
    <span class="desk-text">
      <span class="desk-name">${escapeHtml(chat.title)}</span>
      <span class="desk-status"><span class="status-dot ${chat.status}" aria-hidden="true"></span>${status}</span>
    </span>
  </button>`;
}

function drawRoom(room, showFloor) {
  const expanded = expandedRooms.has(room.id);
  const working = room.chats.some((chat) => chat.status === "working");
  const desks = expanded ? room.chats : room.chats.slice(0, DESK_LIMIT);
  const floor = office.layout.floors.find((item) => item.id === room.floorId);
  const roomCount = showFloor ? (floor?.name ?? "Main floor") + " · " + count(room.chats.length, "desk")
    : count(room.chats.length, "desk");
  return `<article class="room${working ? " has-work" : ""}" data-room="${escapeHtml(room.id)}"
      draggable="${Boolean(adminCode)}" aria-label="${escapeHtml(room.roomName)} room">
    <header class="room-header">
      <div class="room-title"><span class="room-icon" aria-hidden="true"></span>
        <h2 title="${escapeHtml(room.roomName)}">${escapeHtml(room.roomName)}</h2>
      </div>
      <span class="room-count">${escapeHtml(roomCount)}</span>
    </header>
    <div class="desks">${desks.map(drawDesk).join("")}</div>
    ${room.chats.length > DESK_LIMIT ?
    `<button type="button" class="show-desks" data-expand="${escapeHtml(room.id)}" aria-expanded="${expanded}">
      ${expanded ? "Show fewer desks" : "Show all " + room.chats.length + " desks"}
    </button>` : ""}
  </article>`;
}

function drawOffice() {
  elements.sourceLight.className = "source-light" + (connectionFailed ? " error" : office?.available ? " ready" : "");
  elements.sourceTitle.textContent = connectionFailed ? "Office disconnected"
    : office?.available ? "Local Codex" : "Codex folder unavailable";
  elements.sourceDetail.textContent = "Activity from saved events";
  if (!office) {
    elements.rooms.innerHTML = '<p class="empty-state">Couldn’t read the office. Reconnecting…</p>';
    return;
  }

  elements.manage.disabled = false;
  const rooms = roomList();
  const floor = office.layout.floors.find((item) => item.id === selectedFloor) ?? office.layout.floors[0];
  selectedFloor = floor.id;
  elements.floorNav.innerHTML = office.layout.floors.map((item) => {
    const roomCount = rooms.filter((room) => room.floorId === item.id).length;
    return `<button type="button" class="floor-button" data-floor="${escapeHtml(item.id)}"
       aria-current="${item.id === selectedFloor}" title="${escapeHtml(item.name)}">
      <span class="floor-icon" aria-hidden="true"></span>
      <span class="floor-label">${escapeHtml(item.name)}</span>
      <small aria-label="${count(roomCount, "room")}">${roomCount}</small>
    </button>`;
  }).join("");

  const search = elements.search.value.trim().toLowerCase();
  const visible = [];
  for (const room of rooms) {
    if (!search && room.floorId !== selectedFloor) continue;
    const matchesRoom = [room.name, room.roomName, room.path].some((text) => text.toLowerCase().includes(search));
    const chats = room.chats.filter((chat) =>
      (statusFilter === "all" || chat.status === statusFilter) &&
      (matchesRoom || chat.title.toLowerCase().includes(search)));
    if (chats.length) visible.push({ ...room, chats });
  }
  const stats = visible.flatMap((room) => room.chats);
  elements.floorName.textContent = search ? "Search results" : floor.name;
  elements.floorCount.textContent = [
    count(visible.length, "room"), count(stats.length, "desk"),
    stats.filter((chat) => chat.status === "working").length + " working",
  ].join(" · ");
  for (const button of document.querySelectorAll("[data-filter]")) {
    button.setAttribute("aria-pressed", button.dataset.filter === statusFilter);
  }

  if (visible.length) {
    elements.rooms.innerHTML = visible.map((room) => drawRoom(room, Boolean(search))).join("");
  } else if (!office.available) {
    elements.rooms.innerHTML = '<div class="empty-state"><strong>Codex session folder unavailable</strong>' +
      "Start a chat in Codex or set CODEX_HOME to its data folder.</div>";
  } else if (search || statusFilter === "working") {
    elements.rooms.innerHTML = '<div class="empty-state"><strong>No matching desks</strong>Try another search or show all desks.</div>';
  } else {
    elements.rooms.innerHTML = '<div class="empty-state"><strong>This floor has no rooms yet</strong>' +
      (rooms.length ? "Use Manage office to move a project room here." : "Saved Codex chats will appear as desks.") +
      "</div>";
  }
}

async function refreshOffice() {
  if (pollInFlight || updatingLayout || draggedRoom) return;
  pollInFlight = true;
  const generation = ++requestGeneration;
  try {
    const next = await request("/api/office");
    if (generation !== requestGeneration) return;
    const repaint = connectionFailed || JSON.stringify(next) !== JSON.stringify(office);
    connectionFailed = false;
    office = next;
    if (repaint) {
      const focusedDesk = document.activeElement?.dataset.chat;
      const focusedFloor = document.activeElement?.dataset.floor;
      drawOffice();
      if (focusedDesk) elements.rooms.querySelector('[data-chat="' + CSS.escape(focusedDesk) + '"]')?.focus();
      if (focusedFloor) elements.floorNav.querySelector('[data-floor="' + CSS.escape(focusedFloor) + '"]')?.focus();
      if (elements.desk.open) drawDeskDetails();
    }
  } catch {
    if (generation !== requestGeneration) return;
    connectionFailed = true;
    drawOffice();
  } finally {
    pollInFlight = false;
  }
}

function drawDeskDetails() {
  const room = roomList().find((item) => item.chats.some((chat) => chat.id === openedDesk));
  const chat = room?.chats.find((item) => item.id === openedDesk);
  elements.deskContext.textContent = room?.roomName ?? "";
  elements.deskTitle.textContent = chat?.title ?? "Chat unavailable";
  elements.deskDetail.innerHTML = chat ? `<dl class="metadata">
    <div><dt>Observed state</dt><dd><span class="status-dot ${chat.status}" aria-hidden="true"></span>${statusLabels[chat.status]}</dd></div>
    <div><dt>Last saved activity</dt><dd>${escapeHtml(dateFormat.format(new Date(chat.updatedAt)))}</dd></div>
    <div><dt>Working folder</dt><dd>${escapeHtml(chat.cwd)}</dd></div>
    <div><dt>Codex chat ID</dt><dd><code>${escapeHtml(chat.id)}</code></dd></div>
  </dl>` : "<p>This chat is no longer in the local session folder.</p>";
}

function openDesk(id) {
  openedDesk = id;
  deskGeneration++;
  transcriptSignature = "";
  elements.deskSession.open = false;
  elements.deskForm.reset();
  elements.deskMessages.replaceChildren();
  deskStatus(elements.deskFeedStatus, adminCode ? "Loading recent messages…" : "");
  deskStatus(elements.deskSendStatus, "");
  drawDeskDetails();
  drawDeskControls();
  elements.desk.showModal();
  void refreshDeskChat();
}

function deskStatus(element, text, isError = false) {
  element.textContent = text;
  element.classList.toggle("is-error", isError);
}

function drawDeskControls() {
  elements.deskUnlock.hidden = Boolean(adminCode);
  elements.deskForm.hidden = !adminCode;
  elements.deskMessages.hidden = !adminCode;
  elements.deskSend.disabled = queuedRequests.has(openedDesk);
  if (!adminCode) deskStatus(elements.deskFeedStatus, "Unlock office management to read and send chat messages.");
}

function chatUrl(threadId) {
  return "/api/chats/" + encodeURIComponent(threadId);
}

function drawTranscript(messages) {
  const signature = JSON.stringify(messages);
  if (signature === transcriptSignature) return;
  const pane = elements.deskMessages;
  const atEnd = !transcriptSignature || pane.scrollHeight - pane.clientHeight - pane.scrollTop < 30;
  transcriptSignature = signature;
  pane.replaceChildren();
  if (!messages.length) {
    const empty = document.createElement("p");
    empty.className = "chat-status";
    empty.textContent = "This chat has no recent saved text messages.";
    pane.append(empty);
    return;
  }
  for (const message of messages) {
    const bubble = document.createElement("article");
    const author = document.createElement("strong");
    const content = document.createElement("p");
    bubble.className = message.role === "user" ? "chat-bubble user" : "chat-bubble";
    author.textContent = message.role === "user" ? "You" : "Codex";
    content.textContent = message.text;
    bubble.append(author, content);
    pane.append(bubble);
  }
  if (atEnd) pane.scrollTop = pane.scrollHeight;
}

function expireOfficeAccess() {
  adminCode = "";
  transcriptSignature = "";
  elements.deskMessages.replaceChildren();
  drawOffice();
  drawDeskControls();
}

async function refreshDeskChat() {
  if (!openedDesk || !elements.desk.open || !adminCode) return;
  const generation = deskGeneration;
  if (transcriptRequest === generation) return;
  transcriptRequest = generation;
  try {
    const { messages } = await request(chatUrl(openedDesk), { headers: { Authorization: "Bearer " + adminCode } });
    if (generation !== deskGeneration) return;
    drawTranscript(messages);
    deskStatus(elements.deskFeedStatus, "");
  } catch (error) {
    if (generation !== deskGeneration) return;
    if (error.status === 401) expireOfficeAccess();
    else deskStatus(elements.deskFeedStatus, error.message, true);
  } finally {
    if (transcriptRequest === generation) transcriptRequest = undefined;
  }
}

elements.deskForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const chat = openedDesk;
  const generation = deskGeneration;
  const prompt = elements.deskPrompt.value.trim();
  if (!chat || !adminCode || queuedRequests.has(chat)) return;
  if (!prompt) {
    deskStatus(elements.deskSendStatus, "Write a message to Codex.", true);
    elements.deskPrompt.focus();
    return;
  }
  queuedRequests.add(chat);
  drawDeskControls();
  deskStatus(elements.deskSendStatus, "Queueing your message…");
  try {
    await request(chatUrl(chat), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + adminCode },
      body: JSON.stringify({ prompt }),
    });
    if (generation === deskGeneration) {
      if (elements.deskPrompt.value.trim() === prompt) elements.deskPrompt.value = "";
      deskStatus(elements.deskSendStatus, "Queued. Open the chat in Codex if it’s closed.");
      void refreshDeskChat();
    }
  } catch (error) {
    if (generation === deskGeneration) {
      if (error.status === 401) expireOfficeAccess();
      deskStatus(elements.deskSendStatus, error.message, true);
    }
  } finally {
    queuedRequests.delete(chat);
    if (elements.desk.open) drawDeskControls();
  }
});

elements.desk.addEventListener("close", () => {
  deskGeneration++;
  openedDesk = undefined;
  elements.deskMessages.replaceChildren();
  elements.deskForm.reset();
});

function floorOptions(selected) {
  return office.layout.floors.map((floor) =>
    `<option value="${escapeHtml(floor.id)}"${floor.id === selected ? " selected" : ""}>${escapeHtml(floor.name)}</option>`
  ).join("");
}

function drawManager() {
  if (!adminCode) {
    elements.managerContent.innerHTML = `<form class="form-grid" data-admin-action="unlock">
      <p>Enter the admin code shown when the hub started.</p>
      <label>Admin code <input name="adminCode" type="password" autocomplete="off" required></label>
      <button type="submit" class="action-button">Unlock</button>
    </form>`;
    return;
  }

  const rooms = roomList();
  const selection = rooms.find((room) => room.id === managedProject) ?? rooms[0];
  managedProject = selection?.id;
  const floors = office.layout.floors;
  elements.managerContent.innerHTML = `<h3>Floors</h3>
    <form class="form-grid inline-form" data-admin-action="add-floor">
      <label>New floor name <input name="name" maxlength="60" required></label>
      <button type="submit" class="action-button">Add floor</button>
    </form>
    <ul class="floor-edit-list">
      ${floors.map((floor, index) => {
        const id = escapeHtml(floor.id);
        const name = escapeHtml(floor.name);
        const occupied = Object.values(office.layout.rooms).some((room) => room.floorId === floor.id);
        return `<li class="floor-edit">
          <form data-admin-action="rename-floor" data-floor-id="${id}">
            <input name="name" aria-label="Name for ${name}" value="${name}" maxlength="60" required>
            <button type="submit" class="text-button" aria-label="Rename ${name}">Rename</button>
          </form>
          <button type="button" class="text-button" data-floor-change="up" data-floor-id="${id}"
            aria-label="Move ${name} up" ${index === 0 ? "disabled" : ""}>Up</button>
          <button type="button" class="text-button" data-floor-change="down" data-floor-id="${id}"
            aria-label="Move ${name} down" ${index === floors.length - 1 ? "disabled" : ""}>Down</button>
          ${floor.id !== "main" ? `<button type="button" class="text-button remove"
            data-floor-change="remove" data-floor-id="${id}" aria-label="Remove ${name}"
            ${occupied ? "disabled" : ""}>Remove</button>` : ""}
        </li>`;
      }).join("")}
    </ul>
    <h3>Project rooms</h3>
    ${selection ? `<div class="form-grid">
      <label>Project room
        <select id="room-choice">
          ${rooms.map((room) =>
          `<option value="${escapeHtml(room.id)}"${room.id === selection.id ? " selected" : ""}>${escapeHtml(room.roomName)}</option>`
        ).join("")}
        </select>
      </label>
      <form class="form-grid inline-form" data-admin-action="move-room">
        <label>Destination floor <select name="floorId">${floorOptions(selection.floorId)}</select></label>
        <button type="submit" class="action-button">Move room</button>
      </form>
      <form class="form-grid inline-form" data-admin-action="rename-room">
        <label>Room name <input name="name" value="${escapeHtml(selection.roomName)}" maxlength="60" required></label>
        <button type="submit" class="text-button">Rename room</button>
      </form>
      <p class="form-help">You can also drag a room onto a floor in the sidebar.</p>
    </div>` : '<p class="form-help">Project rooms appear once Codex chats are discovered.</p>'}`;
}

async function changeLayout(action, successMessage) {
  if (updatingLayout) return;
  if (!adminCode) {
    message("Unlock office management to change the layout.", true);
    return;
  }
  updatingLayout = true;
  requestGeneration++;
  let conflict = false;
  try {
    const { layout } = await request("/api/layout", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + adminCode },
      body: JSON.stringify({ revision: office.layout.revision, action }),
    });
    office.layout = layout;
    if (action.type === "add-floor") selectedFloor = layout.floors.at(-1).id;
    drawOffice();
    if (elements.manager.open) drawManager();
    message(successMessage);
  } catch (error) {
    conflict = error.status === 409;
    if (error.status === 401) {
      adminCode = "";
      drawOffice();
      if (elements.manager.open) drawManager();
    }
    message(error.message, true);
  } finally {
    updatingLayout = false;
    if (conflict) {
      await refreshOffice();
      if (elements.manager.open) drawManager();
    }
  }
}

elements.search.addEventListener("input", drawOffice);
document.querySelector(".filters").addEventListener("click", (event) => {
  const button = event.target.closest("[data-filter]");
  if (!button) return;
  statusFilter = button.dataset.filter;
  drawOffice();
});

elements.floorNav.addEventListener("click", (event) => {
  const button = event.target.closest("[data-floor]");
  if (!button) return;
  selectedFloor = button.dataset.floor;
  elements.search.value = "";
  drawOffice();
  elements.floorNav.querySelector('[aria-current="true"]')?.focus();
});

elements.rooms.addEventListener("click", (event) => {
  const button = event.target.closest("[data-chat], [data-expand]");
  if (button?.dataset.chat) openDesk(button.dataset.chat);
  else if (button?.dataset.expand) {
    const projectId = button.dataset.expand;
    if (expandedRooms.has(projectId)) expandedRooms.delete(projectId);
    else expandedRooms.add(projectId);
    drawOffice();
    elements.rooms.querySelector('[data-expand="' + CSS.escape(projectId) + '"]')?.focus();
  }
});

document.addEventListener("keydown", (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.repeat ||
    !(event.target instanceof Element) || event.target.matches("input, textarea, select, [contenteditable]")) return;
  if (event.key === "/" && !elements.manager.open && !elements.desk.open) {
    event.preventDefault();
    elements.search.focus();
  }
  const deskButton = event.target.closest("[data-chat]");
  if (deskButton && event.key.toLowerCase() === "e") openDesk(deskButton.dataset.chat);
});

elements.manage.addEventListener("click", () => {
  unlockFromDesk = false;
  elements.managerNotice.hidden = true;
  drawManager();
  elements.manager.showModal();
});

elements.deskUnlock.addEventListener("click", () => {
  unlockFromDesk = true;
  elements.managerNotice.hidden = true;
  drawManager();
  elements.manager.showModal();
});

elements.managerContent.addEventListener("change", (event) => {
  if (event.target.id !== "room-choice") return;
  managedProject = event.target.value;
  const room = roomList().find((item) => item.id === managedProject);
  if (!room) return;
  elements.managerContent.querySelector('[name="floorId"]').value = room.floorId;
  elements.managerContent.querySelector('[data-admin-action="rename-room"] [name="name"]').value = room.roomName;
});

elements.managerContent.addEventListener("submit", async (event) => {
  const form = event.target.closest("form[data-admin-action]");
  if (!form) return;
  event.preventDefault();
  const values = new FormData(form);
  const type = form.dataset.adminAction;
  if (type === "unlock") {
    const code = String(values.get("adminCode")).trim();
    try {
      await request("/api/admin", { method: "POST", headers: { Authorization: "Bearer " + code } });
      adminCode = code;
      drawOffice();
      if (unlockFromDesk && elements.desk.open) {
        elements.manager.close();
        drawDeskControls();
        deskStatus(elements.deskFeedStatus, "Loading recent messages…");
        void refreshDeskChat();
        elements.deskPrompt.focus();
      } else {
        drawManager();
        message("Office management unlocked.");
      }
    } catch (error) {
      message(error.message, true);
    }
  } else if (type === "add-floor" || type === "rename-floor") {
    await changeLayout({ type, name: values.get("name"), floorId: form.dataset.floorId },
      type === "add-floor" ? "Floor added." : "Floor renamed.");
  } else {
    await changeLayout({ type, projectId: managedProject, floorId: values.get("floorId"), name: values.get("name") },
      type === "move-room" ? "Project room moved." : "Project room renamed.");
  }
});

elements.managerContent.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-floor-change]");
  if (!button) return;
  const floorId = button.dataset.floorId;
  const direction = button.dataset.floorChange;
  if (direction === "remove") await changeLayout({ type: "remove-floor", floorId }, "Floor removed.");
  else await changeLayout({ type: "reorder-floor", floorId, direction }, "Floor order updated.");
});

elements.rooms.addEventListener("dragstart", (event) => {
  const room = event.target.closest(".room[draggable='true']");
  if (!room || !adminCode) return;
  draggedRoom = room.dataset.room;
  event.dataTransfer.setData("text/plain", draggedRoom);
  event.dataTransfer.effectAllowed = "move";
  room.classList.add("dragging");
});

function finishDrag() {
  draggedRoom = undefined;
  for (const item of document.querySelectorAll(".dragging, .drop-target")) {
    item.classList.remove("dragging", "drop-target");
  }
}

elements.rooms.addEventListener("dragend", finishDrag);
elements.floorNav.addEventListener("dragover", (event) => {
  const floor = event.target.closest("[data-floor]");
  if (!floor || !draggedRoom) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "move";
  for (const prior of elements.floorNav.querySelectorAll(".drop-target")) {
    if (prior !== floor) prior.classList.remove("drop-target");
  }
  floor.classList.add("drop-target");
});
elements.floorNav.addEventListener("dragleave", (event) => {
  const floor = event.target.closest("[data-floor]");
  if (floor && !floor.contains(event.relatedTarget)) floor.classList.remove("drop-target");
});
elements.floorNav.addEventListener("drop", async (event) => {
  const floor = event.target.closest("[data-floor]");
  if (!floor || !draggedRoom) return;
  event.preventDefault();
  const projectId = draggedRoom;
  finishDrag();
  await changeLayout({ type: "move-room", projectId, floorId: floor.dataset.floor }, "Project room moved.");
});

await refreshOffice();
setInterval(refreshOffice, 5000);
setInterval(refreshDeskChat, 2000);
