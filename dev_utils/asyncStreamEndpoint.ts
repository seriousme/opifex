export interface AsyncStreamEndpoint {
  readable: AsyncIterable<Uint8Array>;
  canWrite: boolean;
  write: (chunk: Uint8Array) => Promise<void>;
  close: () => void;
}
