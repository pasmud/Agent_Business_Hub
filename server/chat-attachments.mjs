import { mkdir, mkdtemp, rmdir, unlink, writeFile } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import { attachmentMediaType, MAX_FILES, MAX_FILE_BYTES } from "../public/chat-attachments.js";
import { validImageUpload } from "./chat-images.mjs";

export const MAX_FILE_UPLOAD_LENGTH = Math.ceil(MAX_FILE_BYTES / 3) * 4 + 2048;

export function readFileUploads(files, existingImages) {
  if (!Array.isArray(files) || files.length + existingImages.length > MAX_FILES) return null;
  const imageUrls = [...existingImages];
  let size = existingImages.reduce((total, url) => total + Buffer.byteLength(url.split(",", 2)[1], "base64"), 0);
  const uploads = [];
  for (const file of files) {
    if (typeof file?.name !== "string" || !file.name.trim() || file.name.length > 180 ||
        /[\x00-\x1f/\\]/.test(file.name) || typeof file.data !== "string") return null;
    const bytes = Buffer.from(file.data, "base64");
    size += bytes.length;
    if (!bytes.length || size > MAX_FILE_BYTES || bytes.toString("base64") !== file.data) return null;
    const mediaType = attachmentMediaType(file.name);
    const url = mediaType ? "data:" + mediaType + ";base64," + file.data : undefined;
    if (mediaType?.startsWith("image/")) imageUrls.push(url);
    uploads.push({ name: file.name, bytes, mediaType, url });
  }
  return validImageUpload(imageUrls) ? uploads : null;
}

export async function prepareFilePrompt(dataDir, prompt, uploads) {
  const media = uploads.filter(({ url }) => url).map(({ mediaType, url }) => ({
    type: mediaType.startsWith("image/") ? "image" : "audio", url,
  }));
  const documents = uploads.filter(({ url }) => !url);
  if (!documents.length) return { prompt, media };

  // Keep files outside the project so pending Codex prompts can read them after a restart.
  const root = resolve(dataDir, "attachments");
  await mkdir(root, { recursive: true, mode: 0o700 });
  const directory = await mkdtemp(join(root, "upload-"));
  const paths = [];
  try {
    for (const [index, file] of documents.entries()) {
      const name = file.name.replace(/[^\p{L}\p{N}._-]/gu, "_");
      const extension = extname(name);
      const stem = basename(name, extension).replace(/^\.+/, "").slice(0, 80) || "file";
      const path = join(directory, (index + 1) + "-" + stem + extension.slice(0, 18));
      paths.push(path);
      await writeFile(path, file.bytes, { flag: "wx", mode: 0o600 });
    }
  } catch (error) {
    await Promise.allSettled(paths.map((path) => unlink(path)));
    await rmdir(directory).catch(() => {});
    throw error;
  }
  const files = "Attached files\n" + paths.map((path) => "- " + path).join("\n");
  return { prompt: prompt ? prompt + "\n\n" + files : files, media };
}
