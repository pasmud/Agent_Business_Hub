import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readSetting, saveSetting } from "./office.js";

const SINCE = "agent-business-hub.done-since";
const SOUND = "agent-business-hub.completion-sound";
const LAST_CHIME = "agent-business-hub.last-chime";
const VIEWED_PREFIX = "agent-business-hub.done-viewed.";

function playChime(audio) {
  for (const [index, pitch] of [660, 880].entries()) {
    const at = audio.currentTime + index * 0.13;
    const oscillator = audio.createOscillator();
    const volume = audio.createGain();
    oscillator.frequency.value = pitch;
    oscillator.connect(volume);
    volume.connect(audio.destination);
    volume.gain.setValueAtTime(0.0001, at);
    volume.gain.exponentialRampToValueAtTime(0.055, at + 0.025);
    volume.gain.exponentialRampToValueAtTime(0.0001, at + 0.23);
    oscillator.start(at);
    oscillator.stop(at + 0.24);
    oscillator.onended = () => { oscillator.disconnect(); volume.disconnect(); };
  }
}

export function useCompletions(rooms, available) {
  const [since, setSince] = useState(() => Number(readSetting(SINCE)) || Date.now());
  const [sound, setSound] = useState(() => readSetting(SOUND) !== "off");
  const audio = useRef();
  const observed = useRef(null);
  const [viewed, setViewed] = useState(() => new Map());
  const completions = useMemo(() => rooms.flatMap(({ id: projectId, roomName, chats }) =>
    chats.filter(({ replyCompletedAt }) => replyCompletedAt > since)
      .map((chat) => ({ ...chat, projectId, roomName })))
    .sort((a, b) => b.replyCompletedAt - a.replyCompletedAt), [rooms, since]);
  const entries = useMemo(() => completions.filter(({ id, replyCompletedAt }) =>
    replyCompletedAt > Math.max(viewed.get(id) ?? 0, Number(readSetting(VIEWED_PREFIX + id)) || 0)
  ), [completions, viewed]);

  const rememberViewed = useCallback((id, completedAt) => {
    setViewed((previous) => completedAt > (previous.get(id) ?? 0)
      ? new Map(previous).set(id, completedAt) : previous);
  }, []);

  const markViewed = useCallback((id, completedAt) => {
    if (completedAt <= since) return;
    const key = VIEWED_PREFIX + id;
    if (completedAt > (Number(readSetting(key)) || 0)) saveSetting(key, completedAt);
    rememberViewed(id, completedAt);
  }, [rememberViewed, since]);

  function armAudio() {
    if (!window.AudioContext) return;
    try {
      audio.current ??= new AudioContext();
      if (audio.current.state === "suspended") void audio.current.resume().catch(() => {});
    } catch { /* The Done count also works without an audio device. */ }
  }

  useEffect(() => { saveSetting(SINCE, since); }, [since]);

  useEffect(() => {
    function activate() { if (sound) armAudio(); }
    function sync(event) {
      if (event.key === SINCE && Number(event.newValue)) setSince(Number(event.newValue));
      if (event.key === SOUND) setSound(event.newValue !== "off");
      if (event.key?.startsWith(VIEWED_PREFIX)) rememberViewed(event.key.slice(VIEWED_PREFIX.length), Number(event.newValue));
    }
    document.addEventListener("click", activate, true);
    document.addEventListener("keydown", activate, true);
    window.addEventListener("storage", sync);
    return () => {
      document.removeEventListener("click", activate, true);
      document.removeEventListener("keydown", activate, true);
      window.removeEventListener("storage", sync);
    };
  }, [sound, rememberViewed]);

  useEffect(() => {
    if (!available) return;
    const seen = observed.current;
    observed.current ??= new Map();
    let newest = 0;
    for (const { id, replyCompletedAt } of completions) {
      if (seen && replyCompletedAt > (seen.get(id) ?? 0)) newest = Math.max(newest, replyCompletedAt);
      observed.current.set(id, replyCompletedAt);
    }
    if (sound && audio.current?.state === "running" && newest > Number(readSetting(LAST_CHIME))) {
      saveSetting(LAST_CHIME, newest);
      playChime(audio.current);
    }
  }, [completions, sound, available]);

  function toggleSound() {
    if (!sound) armAudio();
    saveSetting(SOUND, sound ? "off" : "on");
    setSound(!sound);
  }

  return { entries, sound, toggleSound, markViewed, clear: () => setSince(Date.now()) };
}
