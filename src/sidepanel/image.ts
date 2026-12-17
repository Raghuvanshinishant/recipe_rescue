export const MAX_SIDE = 1600;

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

async function bytesOf(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') return new Uint8Array(await blob.arrayBuffer());
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

/** Base64 of the image, downscaled to at most 1600 px on the long side and re-encoded as JPEG.
 *  Where the browser cannot decode or draw (tests), the file's own bytes and type go as they are. */
export async function fileToImagePart(file: Blob): Promise<{ mimeType: string; data: string }> {
  if (typeof createImageBitmap === 'function' && typeof OffscreenCanvas === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = new OffscreenCanvas(width, height);
      canvas.getContext('2d')?.drawImage(bitmap, 0, 0, width, height);
      bitmap.close?.();
      const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
      return { mimeType: 'image/jpeg', data: toBase64(await bytesOf(jpeg)) };
    } catch {
      // Undecodable here: fall through and let Gemini try the original.
    }
  }
  return { mimeType: file.type, data: toBase64(await bytesOf(file)) };
}
