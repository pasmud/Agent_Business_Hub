import React from "react";
import { Tag } from "lucide-react";
import { Select } from "@/components/glass/select";
import { chatTagLabels } from "@/lib/chat-tags";

export function ChatTagMark({ tag }) {
  const label = chatTagLabels[tag];
  return label ? <span className="chat-tag-mark" data-chat-tag={tag}
    role="img" aria-label={label + " color tag"} title={label} /> : null;
}

export function ChatTagPicker({ chat, onChange }) {
  const label = chatTagLabels[chat.colorTag];
  return <div className="chat-tag-picker" data-chat-tag={chat.colorTag}
    title={label ? label + " color tag" : "Set color tag"}>
    <Tag aria-hidden />
    <span className="chat-tag-label" aria-hidden>{label ?? "Tag"}</span>
    <Select aria-label={"Color tag for " + chat.title} value={chat.colorTag ?? ""}
      onChange={(event) => onChange(chat.id, event.target.value)}>
      <option value="">No tag</option>
      {Object.entries(chatTagLabels).map(([tag, name]) => <option key={tag} value={tag}>{name}</option>)}
    </Select>
  </div>;
}
