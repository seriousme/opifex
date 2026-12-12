import type { ConnAddr, ConnNext } from "../connNext/connNext.ts";
import { createAsyncStreamPair } from "./asyncStreamPair.ts";
import { asyncStreamToNext } from "./asyncStreamToNext.ts";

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

  const input = asyncStreamToNext(asyncInput);
  const output = asyncStreamToNext(asyncOutput);

  input.remoteAddr = mockAddr;
  input.localAddr = mockAddr;
  output.remoteAddr = mockAddr;
  output.localAddr = mockAddr;

  return { input, output };
}
