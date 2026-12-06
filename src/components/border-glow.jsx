import React from "react";

export function BorderGlow({ active }) {
  return <span className="agent-border-glow" data-active={active || undefined} aria-hidden="true" />;
}
