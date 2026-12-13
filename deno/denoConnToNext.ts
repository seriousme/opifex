import type { ConnAddr, ConnNext } from "../connNext/connNext.ts";

export function denoConnToNext(conn: Deno.Conn): ConnNext {
  // Convert Deno network addresses to custom ConnAddr format
  const formatAddr = (addr: Deno.Addr): ConnAddr => {
    if (addr.transport === "tcp" || addr.transport === "udp") {
      return {
        transport: addr.transport,
        hostname: addr.hostname,
        port: addr.port,
      };
    }
    const unixAddr = addr as Deno.UnixAddr;
    return {
      transport: "unix",
      path: unixAddr.path,
    };
  };

  // Utilize a BYOB (Bring Your Own Buffer) reader on Deno's readable stream
  // This enables exact sizing and zero-copy reads on the kernel buffer
  const reader = conn.readable.getReader({ mode: "byob" });
  const writer = conn.writable.getWriter();

  return {
    remoteAddr: formatAddr(conn.remoteAddr),
    localAddr: formatAddr(conn.localAddr),

    /** Read the next available chunk. */
    async read(): Promise<Uint8Array | null> {
      try {
        const buffer = new Uint8Array(65536);
        const { value, done } = await reader.read(buffer);
        if (!value) return null;
        const chunk = value.byteLength === buffer.byteLength
          ? value
          : value.subarray(0, value.byteLength);
        if (done && chunk.byteLength === 0) return null;
        return chunk;
      } catch {
        return null;
      }
    },

    /**
     * Write via Deno's WritableStream with built-in backpressure handling
     */
    async write(data: Uint8Array): Promise<void> {
      // writer.write automatically pauses the promise when the TCP pipe is full
      await writer.write(data);
    },

    get canWrite(): boolean {
      const desiredSize = writer.desiredSize;
      return desiredSize === null || desiredSize > 0;
    },

    /**
     * Gracefully close reader, writer, and socket connection
     */
    close(): void {
      try {
        writer.releaseLock();
        reader.releaseLock();
        conn.close();
      } catch {
        /* swallow */
      }
    },

    /**
     * Async Iterator for Deno
     */
    async *[Symbol.asyncIterator]() {
      while (true) {
        const chunk = await this.read();
        if (chunk === null) break;
        yield chunk;
      }
    },
  };
}
