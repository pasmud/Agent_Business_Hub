import React, { useId, useLayoutEffect, useRef } from "react";
import { X } from "lucide-react";
import { Button } from "./button";
import { cn } from "@/lib/glass-cn";

export function OfficeDialog({ title, subtitle, onClose, actions, indicator, className, children, ...props }) {
  const ref = useRef(null);
  const initial = useRef(null);
  const pressedOutside = useRef(false);
  const titleId = useId();
  useLayoutEffect(() => {
    const dialog = ref.current;
    initial.current = document.activeElement;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
      if (initial.current?.isConnected) initial.current.focus();
    };
  }, []);

  function outside(event) {
    if (event.target !== ref.current) return false;
    const rect = ref.current.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX > rect.right ||
      event.clientY < rect.top || event.clientY > rect.bottom;
  }

  return (
    <dialog {...props} ref={ref} closedby="any" aria-labelledby={titleId} onClose={onClose}
      className={cn("office-dialog glass-strong rounded-surface", className)}
      onPointerDown={(event) => { pressedOutside.current = outside(event); }}
      onClick={(event) => {
        if (!("closedBy" in ref.current) && pressedOutside.current && outside(event)) ref.current.close();
        pressedOutside.current = false;
      }}>
      <header className="dialog-heading">
        <div className="min-w-0">
          {subtitle && <p className="secondary-text">{subtitle}</p>}
          <h2 id={titleId}>{indicator}{title}</h2>
        </div>
        <div className="dialog-actions">
          {actions}
          <Button autoFocus type="button" variant="ghost" size="icon-sm" aria-label="Close" onClick={() => ref.current.close()}>
            <X />
          </Button>
        </div>
      </header>
      {children}
    </dialog>
  );
}
