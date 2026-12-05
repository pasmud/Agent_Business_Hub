import React from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { cn } from "@/lib/glass-cn";

export function ResizablePanelGroup({ className, ...props }) {
  return <Group className={cn("glass-panel-group", className)} {...props} />;
}

export const ResizablePanel = Panel;

export function ResizableHandle({ className, ...props }) {
  return <Separator className={cn("glass-resize-handle", className)} {...props} />;
}
