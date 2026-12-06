import React, { useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/glass/button";

export function ControlPopover({ label, title = label, trigger, className, panelClassName, placement = "above", onOpenChange, children }) {
  const id = useId();
  const button = useRef(null);
  const menu = useRef(null);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    if (!open) return;
    function place() {
      const bounds = button.current.getBoundingClientRect();
      const panel = menu.current;
      const left = Math.max(8, Math.min(bounds.left, innerWidth - panel.offsetWidth - 8));
      const above = bounds.top - 12;
      const below = innerHeight - bounds.bottom - 12;
      const showBelow = placement === "below" ? below >= 160 || below >= above : above < 160 && below > above;
      panel.style.setProperty("--control-menu-left", left + "px");
      panel.style.setProperty("--control-menu-top", showBelow ? bounds.bottom + 6 + "px" : "auto");
      panel.style.setProperty("--control-menu-bottom", showBelow ? "auto" : innerHeight - bounds.top + 6 + "px");
      panel.style.setProperty("--control-menu-height", Math.max(32, showBelow ? below : above) + "px");
    }
    place();
    window.addEventListener("resize", place);
    document.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", place, true);
    };
  }, [open, placement]);

  return <>
    <Button ref={button} type="button" size="sm" variant={open ? "tinted" : "ghost"} className={className}
      popoverTarget={id} aria-label={label} title={title} aria-expanded={open} aria-controls={id}>{trigger}</Button>
    <div id={id} ref={menu} popover="auto" className={"control-popover glass-strong rounded-surface panel-scroll " + (panelClassName ?? "")}
      onToggle={(event) => {
        const showing = event.currentTarget.matches(":popover-open");
        setOpen(showing);
        onOpenChange?.(showing);
      }}>
      {typeof children === "function" ? children(id) : children}
    </div>
  </>;
}
