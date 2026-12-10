import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

export type AllowedImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

const MIME_TO_EXT: Record<AllowedImageMime, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

const EXT_TO_MIME: Record<string, AllowedImageMime> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

export interface DecodedImage {
  buffer: Buffer;
  mimeType: AllowedImageMime;
  ext: string;
}

/**
 * Verifies magic bytes directly from raw binary payload so renamed scripts,
 * HTML documents, or SVG files disguised as raster images are rejected.
 */
function detectMimeFromMagicBytes(buf: Buffer): AllowedImageMime | null {
  if (buf.length < 12) return null;

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }

  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }

  return null;
}

export function decodeAndValidateImageDataUrl(dataUrl: string): DecodedImage {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl.trim());
  if (!match) {
    throw new Error('Only JPEG, PNG, and WebP images are accepted.');
  }

  const declaredMime = match[1] as AllowedImageMime;
  const base64Body = match[2].replace(/\s+/g, '');
  const buffer = Buffer.from(base64Body, 'base64');

  if (buffer.length === 0) {
    throw new Error('Uploaded image file is empty.');
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    throw new Error('Image exceeds the 5 MB file size limit.');
  }

  const detectedMime = detectMimeFromMagicBytes(buffer);
  if (!detectedMime || detectedMime !== declaredMime) {
    throw new Error('File contents do not match the declared JPEG, PNG, or WebP format.');
  }

  return {
    buffer,
    mimeType: detectedMime,
    ext: MIME_TO_EXT[detectedMime],
  };
}

export function saveValidatedUpload(uploadsDir: string, decoded: DecodedImage): { filename: string; imageUrl: string } {
  const resolvedBase = path.resolve(uploadsDir);
  fs.mkdirSync(resolvedBase, { recursive: true });

  const filename = `${crypto.randomUUID()}.${decoded.ext}`;
  const targetPath = path.resolve(resolvedBase, filename);

  if (!targetPath.startsWith(resolvedBase + path.sep)) {
    throw new Error('Invalid upload destination path.');
  }

  fs.writeFileSync(targetPath, decoded.buffer);
  return {
    filename,
    imageUrl: `/api/uploads/${filename}`,
  };
}

export function resolveSafeUploadFile(
  uploadsDir: string,
  requestedFilename: string
): { filePath: string; mimeType: AllowedImageMime } | null {
  if (!/^[a-f0-9-]{36}\.(jpg|png|webp)$/i.test(requestedFilename)) {
    return null;
  }

  const safeName = path.basename(requestedFilename);
  const resolvedBase = path.resolve(uploadsDir);
  const resolvedFile = path.resolve(resolvedBase, safeName);

  if (!resolvedFile.startsWith(resolvedBase + path.sep)) {
    return null;
  }
  if (!fs.existsSync(resolvedFile)) {
    return null;
  }

  const ext = path.extname(safeName).toLowerCase();
  const mimeType = EXT_TO_MIME[ext];
  if (!mimeType) return null;

  return { filePath: resolvedFile, mimeType };
}

/**
 * Safely reads inline image bytes for server-side Gemini multimodal comparison
 * strictly from either the uploads directory or src/assets/images.
 */
export function readLocalItemImage(
  imageUrl: string | null,
  uploadsDir: string
): { base64: string; mimeType: AllowedImageMime } | null {
  if (!imageUrl) return null;

  if (imageUrl.startsWith('/api/uploads/')) {
    const name = imageUrl.slice('/api/uploads/'.length);
    const resolved = resolveSafeUploadFile(uploadsDir, name);
    if (!resolved) return null;
    const buffer = fs.readFileSync(resolved.filePath);
    if (buffer.length > MAX_IMAGE_BYTES) return null;
    return { base64: buffer.toString('base64'), mimeType: resolved.mimeType };
  }

  if (imageUrl.startsWith('/src/assets/images/')) {
    const rawName = imageUrl.slice('/src/assets/images/'.length);
    if (!/^[a-z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(rawName)) {
      return null;
    }
    const assetsBase = path.resolve(process.cwd(), 'src', 'assets', 'images');
    const resolvedFile = path.resolve(assetsBase, path.basename(rawName));
    if (!resolvedFile.startsWith(assetsBase + path.sep) || !fs.existsSync(resolvedFile)) {
      return null;
    }
    const ext = path.extname(resolvedFile).toLowerCase();
    const mimeType = EXT_TO_MIME[ext];
    if (!mimeType) return null;
    const buffer = fs.readFileSync(resolvedFile);
    if (buffer.length > MAX_IMAGE_BYTES) return null;
    return { base64: buffer.toString('base64'), mimeType };
  }

  return null;
}
