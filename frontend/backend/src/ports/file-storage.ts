export interface FileStorage {
  write(path: string, content: Uint8Array, contentType: string): Promise<void>;
  /** Bounded reads let portable backups transfer originals without signed URLs or browser CORS. */
  readBytes(path: string, offset: number, length: number): Promise<Uint8Array>;
  signedReadUrl(path: string, expiresAt: Date, contentType?: string): Promise<string>;
  remove(path: string): Promise<void>;
}
