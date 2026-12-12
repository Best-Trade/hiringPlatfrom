/**
 * Where uploaded files live. On Workers it is a private R2 bucket (binding DOCUMENTS); the database keeps only the key.
 * A runtime with no store refuses uploads and downloads with files_unavailable.
 */
export interface StoredFile {
  bytes: ArrayBuffer;
  contentType: string;
}

export interface FileStore {
  put(key: string, bytes: ArrayBuffer, contentType: string): Promise<void>;
  get(key: string): Promise<StoredFile | null>;
  delete(key: string): Promise<void>;
}

/** The part of an R2 binding this uses. */
export interface R2Like {
  put(key: string, value: ArrayBuffer, options: { httpMetadata: { contentType: string } }): Promise<unknown>;
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer>; httpMetadata?: { contentType?: string } } | null>;
  delete(key: string): Promise<void>;
}

export const r2FileStore = (bucket: R2Like): FileStore => ({
  put: async (key, bytes, contentType) => {
    await bucket.put(key, bytes, { httpMetadata: { contentType } });
  },
  get: async (key) => {
    const o = await bucket.get(key);
    return o && { bytes: await o.arrayBuffer(), contentType: o.httpMetadata?.contentType ?? 'application/octet-stream' };
  },
  delete: (key) => bucket.delete(key),
});

/** The largest upload, of any kind. */
export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;

/** The type is read from the file's first bytes: the name and the declared type are the sender's word. */
export function sniffDocument(bytes: Uint8Array): { contentType: string; extension: string } | null {
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (starts(0x25, 0x50, 0x44, 0x46, 0x2d)) return { contentType: 'application/pdf', extension: 'pdf' };
  if (starts(0xff, 0xd8, 0xff)) return { contentType: 'image/jpeg', extension: 'jpg' };
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { contentType: 'image/png', extension: 'png' };
  return null;
}
