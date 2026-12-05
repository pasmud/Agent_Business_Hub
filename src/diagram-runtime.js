import mermaid from "mermaid";

window.addEventListener("message", async (event) => {
  if (event.source !== window.parent || !event.origin.startsWith("http://")) return;
  const { id, source, dark } = event.data ?? {};
  if (typeof id !== "string" || typeof source !== "string" || source.length > 16000) return;
  let svg = null;
  try {
    // Disallow diagram-provided configuration; the renderer owns these settings.
    if (!/^---(?:\r?\n|$)/.test(source) && !/%%\s*\{/.test(source)) {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        theme: dark ? "dark" : "neutral",
        htmlLabels: false,
        flowchart: { htmlLabels: false },
        maxTextSize: 16000,
        maxEdges: 160,
        suppressErrorRendering: true,
      });
      const rendered = await mermaid.render("diagram-" + id, source);
      svg = rendered.svg;
    }
  } catch {
    // Show the source in the hub when diagram syntax or rendering fails.
  }
  window.parent.postMessage({ id, svg }, event.origin);
});
