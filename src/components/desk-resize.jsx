import React, { useRef, useState } from "react";
import { readSetting, saveSetting } from "@/lib/office";

const dimensions = {
  width: { fallback: 688, minimum: 340, direction: "vertical", expand: "ArrowLeft", shrink: "ArrowRight" },
  height: { fallback: 0, minimum: 400, direction: "horizontal", expand: "ArrowDown", shrink: "ArrowUp" },
};

export function useDeskSize() {
  const [width, setWidth] = useState(() => storedSize("width"));
  const [height, setHeight] = useState(() => storedSize("height"));
  return {
    style: { "--desk-width": width + "px", "--desk-height": height ? height + "px" : "100dvh" },
    handles: <><DeskResizeHandle axis="width" setSize={setWidth} /><DeskResizeHandle axis="height" setSize={setHeight} /></>,
  };
}

function storedSize(axis) {
  return Number(readSetting("agent-business-hub.desk-" + axis)) || dimensions[axis].fallback;
}

function DeskResizeHandle({ axis, setSize }) {
  const drag = useRef(null);
  const horizontal = axis === "width";
  const { minimum, direction, expand, shrink } = dimensions[axis];
  const coordinate = (event) => horizontal ? -event.clientX : event.clientY;
  const limit = (value) => Math.max(minimum, Math.min(value, (horizontal ? innerWidth : innerHeight) - 24));
  const dialogSize = (event) => event.currentTarget.closest("dialog").getBoundingClientRect()[axis];

  function record(value) {
    setSize(value);
    saveSetting("agent-business-hub.desk-" + axis, value);
  }

  return <div role="separator" tabIndex={0} aria-orientation={direction} aria-label={"Resize chat " + axis}
    className={"desk-resize desk-resize-" + axis}
    onPointerDown={(event) => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { start: coordinate(event), initial: dialogSize(event) };
    }}
    onPointerMove={(event) => {
      if (drag.current) setSize(limit(drag.current.initial + coordinate(event) - drag.current.start));
    }}
    onLostPointerCapture={(event) => {
      if (drag.current) record(limit(dialogSize(event)));
      drag.current = null;
    }}
    onKeyDown={(event) => {
      if (![expand, shrink].includes(event.key)) return;
      event.preventDefault();
      record(limit(dialogSize(event) + (event.key === expand ? 1 : -1) * (event.shiftKey ? 80 : 24)));
    }} />;
}
