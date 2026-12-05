import { attachmentMediaType, FILE_LIMIT_TEXT, MAX_FILES, MAX_FILE_BYTES } from "./chat-attachments.js";
import { MAX_IMAGE_BYTES } from "./chat-images.js";
import { createCompletionPanel } from "./office-completions.js";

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
  deskActivity: document.querySelector("#desk-activity"),
  deskWorkStatus: document.querySelector("#desk-work-status"),
  deskWorkLabel: document.querySelector("#desk-work-label"),
  deskQueueCount: document.querySelector("#desk-queue-count"),
  deskWorkDetail: document.querySelector("#desk-work-detail"),
  deskConnection: document.querySelector("#desk-connection"),
  deskEvents: document.querySelector("#desk-events"),
  deskEventList: document.querySelector("#desk-event-list"),
  deskMessages: document.querySelector("#desk-messages"),
  deskTranscript: document.querySelector("#desk-transcript"),
  deskWorkingBubble: document.querySelector("#desk-working-bubble"),
  deskWorkingText: document.querySelector("#desk-working-text"),
  deskUnlock: document.querySelector("#desk-unlock"),
  deskForm: document.querySelector("#desk-prompt-form"),
  deskPrompt: document.querySelector("#desk-prompt"),
  deskPromptLabel: document.querySelector("#desk-prompt-label"),
  deskFileInput: document.querySelector("#desk-file-input"),
  deskFilePreviews: document.querySelector("#desk-file-previews"),
  deskAttach: document.querySelector("#desk-attach"),
  deskSend: document.querySelector("#desk-send"),
  deskSendStatus: document.querySelector("#desk-send-status"),
  manager: document.querySelector("#manager"),
  managerNotice: document.querySelector("#manager-notice"),
  managerContent: document.querySelector("#manager-content"),
};

const statusLabels = { working: "Working", idle: "Idle", unknown: "State unknown", saved: "Saved" };
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const messageTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });
const activityTime = new Intl.DateTimeFormat(undefined, { timeStyle: "medium" });
const completions = createCompletionPanel({ openDesk, formatTime: (at) => dateFormat.format(at) });
const activityLabels = {
  ready: "Ready for a message",
  queued: "Waiting for Codex",
  started: "Turn started",
  thinking: "Thinking",
  command: "Running a command",
  commandDone: "Command finished",
  commandFailed: "Command failed",
  edit: "Editing files",
  editDone: "File changes finished",
  editFailed: "File change failed",
  tool: "Using tools",
  toolDone: "Tool finished",
  toolFailed: "Tool failed",
  input: "Waiting for input",
  inputReceived: "Input request finished",
  reply: "Reply saved",
  complete: "Turn complete",
  interrupted: "Turn interrupted",
  unknown: "State unknown",
};
const ACTIVE_STATES = new Set(["thinking", "command", "edit", "tool", "input"]);
const WORKING_STATES = new Set(["thinking", "command", "edit", "tool"]);
const DESK_LIMIT = 6;
const expandedRooms = new Set();
let office;
let selectedFloor = "main";
let statusFilter = "all";
let adminCode = "";
let managedProject;
let openedDesk;
let deskGeneration = 0;
let deskFeed;
let attachedFiles = [];
let readingFiles = false;
let displayedMessages;
let displayedEvents = "";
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
  completions.update(rooms);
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
  elements.deskPromptLabel.textContent = chat ? "Message to " + room.roomName + " | " + chat.title : "Message";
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
  resetDeskFeed();
  elements.deskSession.open = false;
  elements.deskForm.reset();
  resetDeskFiles();
  elements.deskTranscript.replaceChildren();
  deskStatus(elements.deskFeedStatus, adminCode ? "Loading recent messages…" : "");
  deskStatus(elements.deskSendStatus, "");
  drawDeskDetails();
  drawDeskControls();
  elements.desk.showModal();
  void watchDeskChat();
}

function deskStatus(element, text, isError = false) {
  if (element.textContent !== text) element.textContent = text;
  element.classList.toggle("is-error", isError);
}

function drawDeskControls() {
  elements.deskUnlock.hidden = Boolean(adminCode);
  elements.deskActivity.hidden = !adminCode;
  elements.deskForm.hidden = !adminCode;
  elements.deskMessages.hidden = !adminCode;
  const busy = readingFiles || queuedRequests.has(openedDesk);
  elements.deskSend.disabled = busy;
  elements.deskAttach.disabled = busy;
  for (const remove of elements.deskFilePreviews.querySelectorAll("button")) remove.disabled = busy;
  if (!adminCode) deskStatus(elements.deskFeedStatus, "Unlock office management to read and send chat messages.");
}

function chatUrl(threadId) {
  return "/api/chats/" + encodeURIComponent(threadId);
}

function sameMessage(message, next) {
  return message.role === next?.role && message.text === next.text && message.sentAt === next.sentAt &&
    message.audioCount === next.audioCount &&
    (message.images?.length ?? 0) === (next.images?.length ?? 0) &&
    (!message.images || message.images.every((image, index) => image === next.images[index]));
}

function nearTranscriptEnd() {
  const pane = elements.deskMessages;
  return pane.scrollHeight - pane.clientHeight - pane.scrollTop < 30;
}

function drawTranscript(messages) {
  const pane = elements.deskMessages;
  const transcript = elements.deskTranscript;
  const previous = displayedMessages;
  const sameStart = previous?.every((message, index) => sameMessage(message, messages[index]));
  if (sameStart && previous.length === messages.length) return;
  const atEnd = !previous || nearTranscriptEnd();
  displayedMessages = messages;
  if (!sameStart || !previous.length) transcript.replaceChildren();
  if (!messages.length) {
    const empty = document.createElement("p");
    empty.className = "chat-status";
    empty.textContent = "This chat has no recent saved text messages.";
    transcript.append(empty);
    return;
  }
  for (const message of messages.slice(sameStart ? previous.length : 0)) {
    const bubble = document.createElement("article");
    const byline = document.createElement("header");
    const author = document.createElement("strong");
    const content = document.createElement("div");
    bubble.className = message.role === "user" ? "chat-bubble user" : "chat-bubble";
    author.textContent = message.role === "user" ? "You" : "Codex";
    author.className = "chat-author";
    byline.className = "chat-byline";
    byline.append(author);
    if (Number.isFinite(message.sentAt)) {
      const timestamp = document.createElement("time");
      timestamp.dateTime = new Date(message.sentAt).toISOString();
      timestamp.textContent = messageTime.format(message.sentAt);
      byline.append(timestamp);
    }
    content.className = "chat-content";
    if (message.role === "assistant" && typeof message.html === "string") {
      // The local server renders Markdown with raw HTML and unsafe link schemes disabled.
      content.innerHTML = message.html;
    } else {
      content.textContent = message.text;
      content.classList.add("chat-plain");
    }
    bubble.append(byline);
    if (message.text) bubble.append(content);
    if (message.images?.length || message.audioCount) {
      const images = document.createElement("div");
      images.className = "chat-sent-images";
      (message.images ?? []).forEach((url, index) => {
        if (url) {
          const preview = document.createElement("img");
          preview.src = url;
          preview.alt = "Attached image " + (index + 1);
          preview.loading = "lazy";
          images.append(preview);
        } else {
          const label = document.createElement("span");
          label.textContent = "Image attached";
          images.append(label);
        }
      });
      if (message.audioCount) {
        const audio = document.createElement("span");
        audio.textContent = count(message.audioCount, "audio attachment");
        images.append(audio);
      }
      bubble.append(images);
    }
    transcript.append(bubble);
  }
  if (atEnd) pane.scrollTop = pane.scrollHeight;
}

function drawWorkingBubble(state) {
  const show = WORKING_STATES.has(state);
  const atEnd = nearTranscriptEnd();
  elements.deskWorkingBubble.hidden = !show;
  if (show) {
    deskStatus(elements.deskWorkingText, activityLabels[state]);
    if (atEnd) elements.deskMessages.scrollTop = elements.deskMessages.scrollHeight;
  }
}

function drawActivity(activity, queue) {
  const waiting = queue?.pending > 0 && !ACTIVE_STATES.has(activity.state);
  const state = waiting ? "queued" : activity.state;
  drawWorkingBubble(state);
  elements.deskWorkStatus.hidden = false;
  elements.deskWorkStatus.dataset.state = state;
  deskStatus(elements.deskWorkLabel, activityLabels[state]);

  const badge = elements.deskQueueCount;
  badge.hidden = !queue?.pending;
  deskStatus(badge, queue?.pending ? queue.pending + " queued" : "");
  badge.title = queue?.oldestAt ? "Oldest queued prompt since " + dateFormat.format(queue.oldestAt) : "";
  const hint = waiting ? "Open this chat in Codex to pick up queued prompts."
    : state === "input" ? "Respond to the request in Codex."
    : state === "unknown" ? "No recent activity has been saved for this turn."
    : queue === null ? "Queue status is temporarily unavailable." : "";
  deskStatus(elements.deskWorkDetail, hint);

  const signature = JSON.stringify(activity.events);
  if (displayedEvents === signature) return;
  displayedEvents = signature;
  elements.deskEvents.hidden = !activity.events.length;
  elements.deskEventList.replaceChildren(...activity.events.map(({ kind, at }) => {
    const item = document.createElement("li");
    const label = document.createElement("span");
    label.textContent = activityLabels[kind];
    item.append(label);
    if (at !== null) {
      const timestamp = document.createElement("time");
      timestamp.dateTime = new Date(at).toISOString();
      timestamp.textContent = activityTime.format(at);
      timestamp.title = dateFormat.format(at);
      item.append(timestamp);
    }
    return item;
  }));
}

function deskConnection(state) {
  if (state !== "live") elements.deskWorkingBubble.hidden = true;
  elements.deskConnection.dataset.state = state;
  deskStatus(elements.deskConnection, {
    connecting: "Connecting…", live: "Live", reconnecting: "Reconnecting…", offline: "Unavailable",
  }[state]);
}

function resetDeskFeed() {
  deskFeed?.abort();
  deskFeed = undefined;
  displayedMessages = undefined;
  displayedEvents = "";
  elements.deskWorkStatus.hidden = true;
  elements.deskWorkingBubble.hidden = true;
  elements.deskEvents.hidden = true;
  elements.deskEvents.open = false;
  elements.deskEventList.replaceChildren();
  deskStatus(elements.deskWorkDetail, "");
}

function expireOfficeAccess() {
  adminCode = "";
  resetDeskFeed();
  elements.deskTranscript.replaceChildren();
  drawOffice();
  drawDeskControls();
}

async function watchDeskChat() {
  if (!openedDesk || !elements.desk.open || !adminCode || deskFeed) return;
  deskFeed = new AbortController();
  const { signal } = deskFeed;
  const url = chatUrl(openedDesk) + "?watch=1";
  deskConnection("connecting");
  while (!signal.aborted) {
    try {
      const response = await fetch(url, { signal, headers: { Authorization: "Bearer " + adminCode } });
      if (signal.aborted) return;
      if (response.status === 401) return expireOfficeAccess();
      if (response.status === 404) {
        deskConnection("offline");
        deskStatus(elements.deskFeedStatus, "This chat is no longer in the local session folder.", true);
        return;
      }
      if (!response.ok) throw new Error("Could not connect to the desk.");

      let buffer = "";
      for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
        if (signal.aborted) return;
        const lines = (buffer + chunk).split("\n");
        buffer = lines.pop();
        for (const line of lines) {
          const snapshot = JSON.parse(line);
          if (!snapshot.messages) continue; // Heartbeat
          drawTranscript(snapshot.messages);
          drawActivity(snapshot.activity, snapshot.queue);
          deskConnection("live");
          deskStatus(elements.deskFeedStatus, "");
        }
      }
    } catch {
      // Keep the last saved messages visible during a temporary disconnect.
    }
    if (signal.aborted) return;
    deskConnection("reconnecting");
    deskStatus(elements.deskFeedStatus, "");
    await new Promise((resolve) => setTimeout(resolve, 1200));
  }
}

function drawDeskFiles() {
  elements.deskFilePreviews.hidden = !attachedFiles.length;
  elements.deskFilePreviews.replaceChildren(...attachedFiles.map((attached) => {
    const item = document.createElement("li");
    const preview = document.createElement(attached.image ? "img" : "span");
    const filename = document.createElement("span");
    if (attached.image) {
      preview.src = attached.url;
      preview.alt = "";
    } else {
      preview.className = "chat-file-type";
      const extension = attached.file.name.lastIndexOf(".");
      preview.textContent = extension === -1 ? "File" : attached.file.name.slice(extension + 1, extension + 7).toUpperCase();
      preview.setAttribute("aria-hidden", "true");
    }
    filename.className = "chat-file-name";
    filename.textContent = attached.file.name;
    filename.title = filename.textContent;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "chat-remove-file";
    remove.textContent = "×";
    remove.setAttribute("aria-label", "Remove " + filename.textContent);
    remove.addEventListener("click", () => {
      attachedFiles = attachedFiles.filter((file) => file !== attached);
      drawDeskFiles();
      drawDeskControls();
      elements.deskAttach.focus();
    });
    item.append(preview, filename, remove);
    return item;
  }));
}

function resetDeskFiles() {
  attachedFiles = [];
  readingFiles = false;
  elements.deskForm.classList.remove("is-drop-target");
  drawDeskFiles();
}

function readAttachment(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const type = attachmentMediaType(file.name);
      const image = type?.startsWith("image/");
      const data = reader.result.slice(reader.result.indexOf(",") + 1);
      resolve({ file, data, image, url: image ? "data:" + type + ";base64," + data : undefined });
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function addDeskFiles(files) {
  if (!files.length || !openedDesk || !adminCode || readingFiles || queuedRequests.has(openedDesk)) return;
  const batch = [...files];
  const all = [...attachedFiles.map(({ file }) => file), ...batch];
  const totalBytes = all.reduce((sum, file) => sum + file.size, 0);
  const imageBytes = all.filter(({ name }) => attachmentMediaType(name)?.startsWith("image/"))
    .reduce((sum, file) => sum + file.size, 0);
  if (batch.some((file) => !file.name || file.name.length > 180 || !file.size) ||
      all.length > MAX_FILES || totalBytes > MAX_FILE_BYTES || imageBytes > MAX_IMAGE_BYTES) {
    deskStatus(elements.deskSendStatus, FILE_LIMIT_TEXT, true);
    return;
  }
  const generation = deskGeneration;
  readingFiles = true;
  deskStatus(elements.deskSendStatus, "Reading attachments…");
  drawDeskControls();
  try {
    const uploads = await Promise.all(batch.map(readAttachment));
    if (generation !== deskGeneration) return;
    attachedFiles.push(...uploads);
    deskStatus(elements.deskSendStatus, "");
    drawDeskFiles();
  } catch {
    if (generation === deskGeneration) deskStatus(elements.deskSendStatus, "Couldn’t read the selected files.", true);
  } finally {
    if (generation === deskGeneration) {
      readingFiles = false;
      drawDeskControls();
    }
  }
}

elements.deskAttach.addEventListener("click", () => elements.deskFileInput.click());
elements.deskFileInput.addEventListener("change", () => {
  void addDeskFiles(elements.deskFileInput.files);
  elements.deskFileInput.value = "";
});

elements.desk.addEventListener("dragover", (event) => {
  if (!event.dataTransfer.types.includes("Files")) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = adminCode ? "copy" : "none";
  if (adminCode) elements.deskForm.classList.add("is-drop-target");
});
elements.desk.addEventListener("dragleave", (event) => {
  if (!elements.desk.contains(event.relatedTarget)) elements.deskForm.classList.remove("is-drop-target");
});
elements.desk.addEventListener("drop", (event) => {
  if (!event.dataTransfer.types.includes("Files")) return;
  event.preventDefault();
  elements.deskForm.classList.remove("is-drop-target");
  void addDeskFiles(event.dataTransfer.files);
});
elements.deskForm.addEventListener("paste", (event) => {
  const files = Array.from(event.clipboardData?.files ?? []);
  if (!files.length) return;
  event.preventDefault();
  void addDeskFiles(files);
});

elements.deskForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const chat = openedDesk;
  const generation = deskGeneration;
  const prompt = elements.deskPrompt.value.trim();
  const files = attachedFiles.map(({ file, data }) => ({ name: file.name, data }));
  if (!chat || !adminCode || readingFiles || queuedRequests.has(chat)) return;
  if (!prompt && !files.length) {
    deskStatus(elements.deskSendStatus, "Write a message or attach a file.", true);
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
      body: JSON.stringify({ prompt, files }),
    });
    if (generation === deskGeneration) {
      if (elements.deskPrompt.value.trim() === prompt) elements.deskPrompt.value = "";
      resetDeskFiles();
      deskStatus(elements.deskSendStatus, "");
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

if (!("closedBy" in elements.desk)) {
  function onBackdrop(event) {
    if (event.target !== elements.desk) return false;
    const bounds = elements.desk.getBoundingClientRect();
    return event.clientX < bounds.left || event.clientX > bounds.right ||
      event.clientY < bounds.top || event.clientY > bounds.bottom;
  }
  let startedOutside = false;
  elements.desk.addEventListener("pointerdown", (event) => { startedOutside = onBackdrop(event); });
  elements.desk.addEventListener("click", (event) => {
    if (startedOutside && onBackdrop(event)) elements.desk.close();
    startedOutside = false;
  });
}

elements.desk.addEventListener("close", () => {
  deskGeneration++;
  openedDesk = undefined;
  resetDeskFeed();
  elements.deskTranscript.replaceChildren();
  elements.deskForm.reset();
  resetDeskFiles();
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

elements.search.addEventListener("input", () => {
  completions.show();
  drawOffice();
});
document.querySelector(".filters").addEventListener("click", (event) => {
  const button = event.target.closest("[data-filter]");
  if (!button) return;
  statusFilter = button.dataset.filter;
  drawOffice();
});

elements.floorNav.addEventListener("click", (event) => {
  const button = event.target.closest("[data-floor]");
  if (!button) return;
  completions.show();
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
        void watchDeskChat();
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
