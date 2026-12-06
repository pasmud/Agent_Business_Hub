import React from "react";
import { Check, Tag } from "lucide-react";
import { Button } from "@/components/glass/button";
import { ControlPopover } from "@/components/control-popover";
import { chatTagLabels } from "@/lib/chat-tags";

export function ChatTagMark({ tag }) {
  const label = chatTagLabels[tag];
  return label ? <span className="chat-tag-mark" data-chat-tag={tag}
    role="img" aria-label={label + " color tag"} title={label} /> : null;
}

const tagOptions = [["", "No tag"], ...Object.entries(chatTagLabels)];

export function ChatTagPicker({ chat, onChange }) {
  const current = chat.colorTag ?? "";
  const label = chatTagLabels[current];
  return <div className="chat-tag-picker" data-chat-tag={current || undefined}>
    <ControlPopover label={"Color tag for " + chat.title} title={label ? label + " color tag" : "Set color tag"}
      className="chat-tag-toggle" panelClassName="chat-tag-menu" placement="below"
      trigger={<>
        {label ? <span className="chat-tag-swatch" aria-hidden="true" /> : <Tag aria-hidden />}
        <span className="chat-tag-label" aria-hidden>{label ?? "Tag"}</span>
      </>}>
      {(panelId) => <div className="chat-tag-options" role="group" aria-label="Tag colors">
        {tagOptions.map(([tag, name]) => <Button key={tag} type="button" size="sm" shape="rounded"
          variant={tag === current ? "secondary" : "ghost"} className="chat-tag-option" data-chat-tag={tag || "none"}
          aria-pressed={tag === current} popoverTarget={panelId} popoverTargetAction="hide"
          onClick={() => onChange(chat.id, tag)}>
          <span className="chat-tag-swatch" aria-hidden="true" />
          {name}
          {tag === current && <Check className="chat-tag-check" aria-hidden />}
        </Button>)}
      </div>}
    </ControlPopover>
  </div>;
}
