// Embedding vectors are stored as base64 of their Float32 bytes: one short string
// per recipe instead of a ~3000-number array, because loadBox reads all of
// chrome.storage.local on every box change.

export function encodeVector(v: number[]): string {
  const bytes = new Uint8Array(new Float32Array(v).buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function decodeVector(s: string): Float32Array {
  const binary = atob(s);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Float32Array(bytes.buffer);
}
