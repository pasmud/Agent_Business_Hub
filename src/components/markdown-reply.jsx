import React, { memo, useEffect, useRef } from "react";

let frameReady;
let renders = Promise.resolve();
const maxDiagramText = 16000;

function diagramFrame() {
  frameReady ??= new Promise((resolve) => {
    const frame = document.createElement("iframe");
    frame.className = "diagram-frame";
    frame.title = "Local diagram renderer";
    frame.tabIndex = -1;
    frame.inert = true;
    frame.setAttribute("aria-hidden", "true");
    frame.setAttribute("sandbox", "allow-scripts");
    const timer = setTimeout(() => resolve(null), 8000);
    frame.addEventListener("load", () => { clearTimeout(timer); resolve(frame); }, { once: true });
    frame.src = "/diagram/frame";
    document.body.append(frame);
  });
  return frameReady;
}

function requestDiagram(source, dark, signal) {
  const render = renders.then(async () => {
    if (signal.aborted) return null;
    const frame = await diagramFrame();
    if (signal.aborted || !frame) return null;
    return new Promise((resolve) => {
      const id = crypto.randomUUID();
      function finish(svg) {
        clearTimeout(timer);
        window.removeEventListener("message", receive);
        signal.removeEventListener("abort", aborted);
        resolve(svg);
      }
      function aborted() { finish(null); }
      function receive(event) {
        if (event.source !== frame.contentWindow || event.origin !== "null" || event.data?.id !== id) return;
        const { svg } = event.data;
        finish(typeof svg === "string" && svg.startsWith("<svg") && svg.length < 768000 ? svg : null);
      }
      const timer = setTimeout(aborted, 8000);
      window.addEventListener("message", receive);
      signal.addEventListener("abort", aborted, { once: true });
      frame.contentWindow.postMessage({ id, source, dark }, "*");
    });
  });
  renders = render.catch(() => {});
  return render;
}

function codeFigure(code) {
  const figure = document.createElement("figure");
  figure.className = "mermaid-figure";
  const output = document.createElement("div");
  output.className = "mermaid-output";
  output.textContent = "Rendering diagram…";
  const details = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = "Mermaid source";
  details.append(summary);
  const pre = code.parentElement;
  pre.replaceWith(figure);
  details.append(pre);
  figure.append(output, details);
  return { figure, output, details, source: code.textContent.trim() };
}

export const MarkdownReply = memo(function MarkdownReply({ html }) {
  const ref = useRef(null);
  useEffect(() => {
    const code = [...ref.current.querySelectorAll("pre > code.language-mermaid")];
    if (!code.length) return;
    const diagrams = new Map(code.map((element) => {
      const diagram = codeFigure(element);
      return [diagram.figure, diagram];
    }));
    const shown = new Set();
    const pending = new Map();
    function draw(diagram) {
      const { figure, source, output, details } = diagram;
      pending.get(figure)?.abort();
      const controller = new AbortController();
      pending.set(figure, controller);
      const dark = document.documentElement.classList.contains("dark");
      const request = source.length <= maxDiagramText ? requestDiagram(source, dark, controller.signal) : Promise.resolve(null);
      request.catch(() => null).then((svg) => {
        if (controller.signal.aborted) return;
        if (!svg) {
          output.textContent = "Diagram unavailable.";
          details.open = true;
          return;
        }
        const img = document.createElement("img");
        img.alt = "Mermaid diagram";
        img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
        output.replaceChildren(img);
      });
    }
    const visible = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        visible.unobserve(entry.target);
        const diagram = diagrams.get(entry.target);
        shown.add(diagram);
        draw(diagram);
      }
    }, { rootMargin: "160px" });
    diagrams.forEach(({ figure }) => visible.observe(figure));
    const theme = new MutationObserver(() => shown.forEach(draw));
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => {
      for (const controller of pending.values()) controller.abort();
      visible.disconnect();
      theme.disconnect();
    };
  }, [html]);

  // The server renders Markdown with raw HTML and embedded remote images disabled.
  return <div className="chat-markdown" ref={ref} dangerouslySetInnerHTML={{ __html: html }} />;
});
