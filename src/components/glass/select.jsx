import React from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/glass-cn";

export function Select({ children, className, ...props }) {
  return <div className={cn("native-select", className)}>
    <select className="glass-focus bg-fill rounded-control" {...props}>{children}</select>
    <ChevronDown aria-hidden />
  </div>;
}
