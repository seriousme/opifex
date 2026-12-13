import type { ConnAddr, ConnNext } from "../connNext/connNext.ts";

export abstract class BaseConnNext implements ConnNext {
  abstract remoteAddr?: ConnAddr;
  abstract localAddr?: ConnAddr;

  protected closed = false;

  abstract write(data: Uint8Array): Promise<void>;
  abstract close(): void;
  abstract canWrite: boolean;

  /** pull the next chunk when the base class requests it */
  protected abstract pullNextChunk(): Promise<Uint8Array | null>;

  isClosed(): boolean {
    return this.closed;
  }

  async read(): Promise<Uint8Array | null> {
    if (this.closed) return null;

    try {
      const chunk = await this.pullNextChunk();
      if (chunk === null || chunk.byteLength === 0) {
        this.closed = true;
        return null;
      }
      return chunk;
    } catch {
      this.closed = true;
      return null;
    }
  }

  async *[Symbol.asyncIterator]() {
    while (true) {
      const chunk = await this.read();
      if (chunk === null) break;
      yield chunk;
    }
  }
}
