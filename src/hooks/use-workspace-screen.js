import { useCallback, useEffect, useRef, useState } from "react";

export function useWorkspaceScreen(active) {
  const [expanded, setExpanded] = useState(false);
  const [focusedChat, setFocusedChat] = useState(null);
  const nativeRequest = useRef(null);

  const exit = useCallback(() => {
    const request = nativeRequest.current;
    nativeRequest.current = null;
    setExpanded(false);
    if (request) {
      void request.then((entered) => {
        if (entered && !nativeRequest.current && document.fullscreenElement === document.documentElement) {
          return document.exitFullscreen();
        }
      }).catch(() => {});
    }
  }, []);

  function toggle() {
    if (expanded) return exit();
    setExpanded(true);
    const root = document.documentElement;
    if (!document.fullscreenEnabled || document.fullscreenElement || !root.requestFullscreen) return;
    const request = root.requestFullscreen().then(() => true, () => false);
    nativeRequest.current = request;
    void request.then((entered) => {
      if (!entered && nativeRequest.current === request) nativeRequest.current = null;
    });
  }

  useEffect(() => {
    function syncBrowserExit() {
      if (!nativeRequest.current || document.fullscreenElement) return;
      nativeRequest.current = null;
      setFocusedChat(null);
      setExpanded(false);
    }
    document.addEventListener("fullscreenchange", syncBrowserExit);
    return () => document.removeEventListener("fullscreenchange", syncBrowserExit);
  }, []);

  useEffect(() => {
    if (active) return;
    setFocusedChat(null);
    exit();
  }, [active, exit]);

  useEffect(() => {
    if (!active || (!expanded && !focusedChat)) return;
    function escape(event) {
      if (event.key !== "Escape" || event.repeat || event.defaultPrevented ||
          event.target.closest?.("select") || document.querySelector("dialog[open], :popover-open")) return;
      event.preventDefault();
      if (focusedChat) setFocusedChat(null);
      else exit();
    }
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [active, expanded, focusedChat, exit]);

  return { expanded: active && expanded, focusedChat: active ? focusedChat : null, setFocusedChat, toggle };
}
