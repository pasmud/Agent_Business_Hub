import { MAX_IMAGES, MAX_IMAGE_BYTES } from "../public/chat-images.js";

export const MAX_IMAGE_DATA_LENGTH = Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + MAX_IMAGES * 32;
const RASTER_DATA_URL = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const PNG_SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");
const JPEG_SIGNATURE = Buffer.from("ffd8ff", "hex");

export function previewImage(url) {
  return typeof url === "string" && url.length <= MAX_IMAGE_DATA_LENGTH && RASTER_DATA_URL.test(url)
    ? url : null;
}

export function validImageUpload(images) {
  if (!Array.isArray(images) || images.length > MAX_IMAGES) return false;
  let bytes = 0;
  for (const image of images) {
    if (!previewImage(image)) return false;
    const separator = image.indexOf(",");
    const encoded = image.slice(separator + 1);
    const data = Buffer.from(encoded, "base64");
    bytes += data.length;
    if (bytes > MAX_IMAGE_BYTES || data.toString("base64") !== encoded) return false;
    if (image.startsWith("data:image/png;") && !data.subarray(0, 8).equals(PNG_SIGNATURE)) return false;
    if (image.startsWith("data:image/jpeg;") && !data.subarray(0, 3).equals(JPEG_SIGNATURE)) return false;
    if (image.startsWith("data:image/webp;") && (data.toString("ascii", 0, 4) !== "RIFF" ||
        data.toString("ascii", 8, 12) !== "WEBP")) return false;
  }
  return true;
}
