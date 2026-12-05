const SINCE_KEY = "agent-business-hub.done-since";
const SOUND_KEY = "agent-business-hub.completion-sound";
const CHIME_KEY = "agent-business-hub.last-chime";

function preference(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function savePreference(key, value) {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // The controls still work for the current tab if browser storage is unavailable.
  }
}

export function createCompletionPanel({ openDesk, formatTime }) {
  const office = document.querySelector("#office-view");
  const done = document.querySelector("#done-view");
  const officeTab = document.querySelector("#office-tab");
  const doneTab = document.querySelector("#done-tab");
  const list = document.querySelector("#done-list");
  const empty = document.querySelector("#done-empty");
  const clear = document.querySelector("#done-clear");
  const sound = document.querySelector("#done-sound");
  const seen = new Map();
  let since = Number(preference(SINCE_KEY)) || Date.now();
  let soundEnabled = preference(SOUND_KEY) !== "off";
  let audio;
  let initialized = false;
  let rooms = [];
  let rendered = "";
  savePreference(SINCE_KEY, since);

  function drawSound() {
    sound.textContent = soundEnabled ? "Sound on" : "Sound off";
    sound.setAttribute("aria-pressed", String(soundEnabled));
  }

  function activateAudio() {
    if (!soundEnabled || !window.AudioContext) return;
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume().catch(() => {});
  }

  function chime(completedAt) {
    if (!soundEnabled || audio?.state !== "running" || completedAt <= Number(preference(CHIME_KEY))) return;
    savePreference(CHIME_KEY, completedAt);
    for (const [index, frequency] of [660, 880].entries()) {
      const beginning = audio.currentTime + index * 0.13;
      const note = audio.createOscillator();
      const volume = audio.createGain();
      note.frequency.value = frequency;
      note.connect(volume);
      volume.connect(audio.destination);
      volume.gain.setValueAtTime(0.0001, beginning);
      volume.gain.exponentialRampToValueAtTime(0.055, beginning + 0.025);
      volume.gain.exponentialRampToValueAtTime(0.0001, beginning + 0.23);
      note.start(beginning);
      note.stop(beginning + 0.24);
      note.onended = () => { note.disconnect(); volume.disconnect(); };
    }
  }

  function show(showDone = false) {
    office.hidden = showDone;
    done.hidden = !showDone;
    officeTab.setAttribute("aria-selected", String(!showDone));
    doneTab.setAttribute("aria-selected", String(showDone));
    officeTab.tabIndex = showDone ? -1 : 0;
    doneTab.tabIndex = showDone ? 0 : -1;
  }

  function update(nextRooms) {
    rooms = nextRooms;
    const completions = rooms.flatMap(({ roomName, chats }) => chats
      .filter(({ replyCompletedAt }) => replyCompletedAt >= since)
      .map(({ id, title, replyCompletedAt }) => ({ id, title, roomName, at: replyCompletedAt })))
      .sort((left, right) => right.at - left.at);
    let latestNew = 0;
    for (const { id, at } of completions) {
      if (at > (seen.get(id) ?? 0)) latestNew = Math.max(at, latestNew);
      seen.set(id, at);
    }
    if (initialized && latestNew) chime(latestNew);
    initialized = true;

    const signature = JSON.stringify(completions);
    if (signature === rendered) return;
    rendered = signature;
    doneTab.textContent = "Done (" + completions.length + ")";
    doneTab.classList.toggle("has-done", completions.length > 0);
    empty.hidden = completions.length > 0;
    clear.disabled = !completions.length;
    const focused = document.activeElement?.dataset.completedChat;
    list.replaceChildren(...completions.map(({ id, title, roomName, at }) => {
      const item = document.createElement("li");
      const button = document.createElement("button");
      const name = document.createElement("strong");
      const project = document.createElement("span");
      const time = document.createElement("time");
      button.type = "button";
      button.dataset.completedChat = id;
      button.className = "done-chat";
      name.textContent = title;
      project.textContent = roomName;
      time.dateTime = new Date(at).toISOString();
      time.textContent = formatTime(at);
      button.append(name, project, time);
      button.addEventListener("click", () => openDesk(id));
      item.append(button);
      return item;
    }));
    if (focused) list.querySelector('[data-completed-chat="' + CSS.escape(focused) + '"]')?.focus();
  }

  officeTab.addEventListener("click", () => show());
  doneTab.addEventListener("click", () => show(true));
  officeTab.parentElement.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const nextDone = event.key === "End" || (event.key !== "Home" && event.target === officeTab);
    show(nextDone);
    (nextDone ? doneTab : officeTab).focus();
  });
  sound.addEventListener("click", () => {
    soundEnabled = !soundEnabled;
    savePreference(SOUND_KEY, soundEnabled ? "on" : "off");
    drawSound();
    activateAudio();
  });
  clear.addEventListener("click", () => {
    since = Date.now();
    savePreference(SINCE_KEY, since);
    seen.clear();
    update(rooms);
  });
  window.addEventListener("storage", (event) => {
    if (event.key === SINCE_KEY && Number(event.newValue)) {
      since = Number(event.newValue);
      update(rooms);
    } else if (event.key === SOUND_KEY) {
      soundEnabled = event.newValue !== "off";
      drawSound();
    }
  });
  document.addEventListener("click", activateAudio, { capture: true });
  document.addEventListener("keydown", activateAudio, { capture: true });
  drawSound();
  return { show, update };
}
