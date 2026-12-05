import { MAX_IMAGES } from "./chat-images.js";

export const MAX_FILES = MAX_IMAGES;
export const MAX_FILE_BYTES = 16 * 1024 * 1024;
export const FILE_LIMIT_TEXT = "Attach up to four files with 16 MB total. Images can total up to 8 MB.";

const MEDIA_TYPES = new Map([
  ["png", "image/png"], ["jpg", "image/jpeg"], ["jpeg", "image/jpeg"], ["webp", "image/webp"],
  ["mp3", "audio/mpeg"], ["wav", "audio/wav"], ["m4a", "audio/mp4"], ["ogg", "audio/ogg"], ["webm", "audio/webm"],
]);

export function attachmentMediaType(name) {
  const extension = name.lastIndexOf(".");
  return extension === -1 ? undefined : MEDIA_TYPES.get(name.slice(extension + 1).toLowerCase());
}

export function splitLocalAttachments(text) {
  const marker = "Attached files\n";
  const separator = text.lastIndexOf("\n\n" + marker);
  if (separator < 0 && !text.startsWith(marker)) return { text, files: [], block: "" };
  const start = separator < 0 ? 0 : separator + 2;
  const files = text.slice(start + marker.length).split("\n").map((line) =>
    /^- (?:[a-z]:[\\/]|[\\/]).*[\\/]attachments[\\/]upload-[\w-]+[\\/]\d+-([^\\/\r\n]+)$/i.exec(line)?.[1]);
  return files.every(Boolean)
    ? { text: text.slice(0, start).trimEnd(), files, block: text.slice(start) }
    : { text, files: [], block: "" };
}
