import React, { useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/glass/button";

export function ComposerPopover({ label, title = label, trigger, className, onOpenChange, children }) {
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
      panel.style.setProperty("--composer-menu-left", left + "px");
      panel.style.setProperty("--composer-menu-bottom", Math.max(8, innerHeight - bounds.top + 6) + "px");
      panel.style.setProperty("--composer-menu-height", Math.max(72, bounds.top - 12) + "px");
    }
    place();
    window.addEventListener("resize", place);
    document.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", place, true);
    };
  }, [open]);

  return <>
    <Button ref={button} type="button" size="sm" variant={open ? "tinted" : "ghost"} className={className}
      popoverTarget={id} aria-label={label} title={title} aria-expanded={open} aria-controls={id}>{trigger}</Button>
    <div id={id} ref={menu} popover="auto" className="composer-popover glass-strong rounded-surface panel-scroll"
      onToggle={(event) => {
        const showing = event.currentTarget.matches(":popover-open");
        setOpen(showing);
        onOpenChange?.(showing);
      }}>
      {children}
    </div>
  </>;
}
