import { BaseConnNext } from "../connNext/baseConnNext.ts";
import type { ConnAddr, ConnNext } from "../connNext/connNext.ts";
import type { AsyncStreamEndpoint } from "./asyncStreamEndpoint.ts";
import { createAsyncStreamPair } from "./asyncStreamPair.ts";

export class AsyncStreamConnNext extends BaseConnNext {
  remoteAddr: ConnAddr = undefined;
  localAddr: ConnAddr = undefined;
  private reader: AsyncIterator<Uint8Array>;
  private endPoint: AsyncStreamEndpoint;

  constructor(endPoint: AsyncStreamEndpoint) {
    super();
    this.endPoint = endPoint;
    this.reader = endPoint.readable[Symbol.asyncIterator]();
  }

  protected async pullNextChunk(): Promise<Uint8Array | null> {
    if (this.closed) {
      return null;
    }

    try {
      const { value, done } = await this.reader.next();
      if (done || !value) {
        this.closed = true;
        return null;
      }
      return value;
    } catch {
      this.closed = true;
      return null;
    }
  }

  async write(chunk: Uint8Array): Promise<void> {
    if (this.closed || !this.endPoint.canWrite) {
      this.closed = true;
      return Promise.reject(new Error("Pipe closed"));
    }
    try {
      await this.endPoint.write(chunk);
    } catch (err) {
      this.closed = true;
      throw err;
    }
  }

  get canWrite(): boolean {
    return !this.closed && this.endPoint.canWrite;
  }

  close(): void {
    if (!this.closed) {
      this.closed = true;
      try {
        this.endPoint.close();
      } catch (_err) {
        /* swallow */
      }
    }
  }
}

export function createConnNextPair(): {
  input: ConnNext;
  output: ConnNext;
} {
  const { input: asyncInput, output: asyncOutput } = createAsyncStreamPair();

  const mockAddr: ConnAddr = {
    transport: "tcp",
    hostname: "127.0.0.1",
    port: 1883,
  };

  const input = new AsyncStreamConnNext(asyncInput);
  const output = new AsyncStreamConnNext(asyncOutput);

  input.remoteAddr = mockAddr;
  input.localAddr = mockAddr;
  output.remoteAddr = mockAddr;
  output.localAddr = mockAddr;

  return { input, output };
}
