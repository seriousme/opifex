import type { ConnNext } from "../connNext/connNext.ts";
import { createConnNextPair } from "./asyncStreamPairToNext.ts";

/**
 * Creates an in-memory mock ConnNext object for unit testing.
 *
 * @param readerBuffs List of Uint8Arrays containing incoming test data
 * @param writerBuf Buffer where outgoing data should be written
 * @param close Optional callback executed on closure
 */
export function createMockConn(
  readerBuffs: Uint8Array[],
  writerBuf: Uint8Array,
  close = () => {},
): ConnNext {
  // Create an async connNext stream pair
  const { input, output } = createConnNextPair();

  // Push all input directly to the input of the StreamPair
  (async () => {
    try {
      for (const buf of readerBuffs) {
        await input.write(buf);
      }
      // Yield so an immediate outbound write in the mock consumer is delivered
      // before EOF closes the whole in-memory pair.
      setTimeout(() => input.close(), 0);
    } catch {
      // ignore errors
    }
  })();

  // Capture written data directly so it is independent of stream scheduling.
  const outputWrite = output.write.bind(output);
  let writerPos = 0;
  output.write = (chunk: Uint8Array): Promise<void> => {
    writerBuf.set(chunk, writerPos);
    writerPos += chunk.byteLength;
    return outputWrite(chunk);
  };

  const outputClose = output.close.bind(output);
  output.close = () => {
    outputClose();
    close();
  };

  return output;
}
