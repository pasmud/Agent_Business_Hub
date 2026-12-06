import { useCallback, useEffect, useState } from "react";
import { readSetting, saveSetting } from "./office.js";

const PREFIX = "agent-business-hub.chat-tag.";
export const chatTagLabels = { blue: "Blue", teal: "Teal", green: "Green", amber: "Amber", rose: "Rose", violet: "Violet" };

function readTags() {
  const tags = {};
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (!key?.startsWith(PREFIX)) continue;
      const tag = readSetting(key);
      if (Object.hasOwn(chatTagLabels, tag)) tags[key.slice(PREFIX.length)] = tag;
    }
  } catch { /* Tags can also be used for this tab only. */ }
  return tags;
}

export function useChatTags() {
  const [tags, setTags] = useState(readTags);

  const setTag = useCallback((id, value) => {
    const tag = Object.hasOwn(chatTagLabels, value) ? value : "";
    saveSetting(PREFIX + id, tag);
    setTags((current) => ({ ...current, [id]: tag }));
  }, []);

  useEffect(() => {
    function sync(event) {
      if (event.key === null) setTags(readTags());
      if (event.key?.startsWith(PREFIX)) {
        const tag = Object.hasOwn(chatTagLabels, event.newValue) ? event.newValue : "";
        setTags((current) => ({ ...current, [event.key.slice(PREFIX.length)]: tag }));
      }
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  return { tags, setTag };
}
