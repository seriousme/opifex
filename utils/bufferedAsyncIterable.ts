import { Deferred } from "./deferred.ts";
import { ArrayQueue } from "./queue.ts";

/**
 * A bounded async iterable that applies backpressure when its buffer is full.
 *
 * @example
 * ```ts
 * const messages = new BufferedAsyncIterable<string>();
 * await messages.push("hello");
 * for await (const item of messages) {
 *   console.log(item); // "hello"
 * }
 * ```
 */
export class BufferedAsyncIterable<T> implements AsyncIterable<T> {
  private readonly buffer = new ArrayQueue<T>();
  private readonly pendingPushes = new ArrayQueue<{
    item: T;
    deferred: Deferred<void>;
  }>();
  private readonly bufferSize: number;
  private done = false;
  private closeReason = "closed";

  #next?: Deferred<T> | undefined;

  constructor(bufferSize = 2048) {
    if (!Number.isSafeInteger(bufferSize) || bufferSize < 1) {
      throw new RangeError("bufferSize must be a positive integer");
    }
    this.bufferSize = bufferSize;
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<Awaited<T>, void, unknown> {
    while (!this.done) {
      yield this.next();
    }
  }

  next(): T | Promise<T> {
    if (this.buffer.size() > 0) {
      const item = this.buffer.dequeue()!;
      const pendingPush = this.pendingPushes.dequeue();
      if (pendingPush) {
        this.buffer.enqueue(pendingPush.item);
        pendingPush.deferred.resolve();
      }
      return item;
    } else if (this.done) {
      throw new Error("Closed");
    }
    this.#next ??= new Deferred<T>();
    return this.#next.promise;
  }

  close(reason = "closed"): void {
    if (this.done) return;
    this.done = true;
    this.closeReason = reason;
    const error = new Error(reason);
    this.#next?.reject(error);
    this.#next = undefined;
    while (this.pendingPushes.size() > 0) {
      this.pendingPushes.dequeue()!.deferred.reject(error);
    }
  }

  readonly push = (item: T): void | Promise<void> => {
    if (this.done) {
      throw new Error(this.closeReason);
    }
    if (this.#next) {
      this.#next.resolve(item);
      this.#next = undefined;
      return;
    }
    if (
      this.buffer.size() < this.bufferSize &&
      this.pendingPushes.isEmpty()
    ) {
      this.buffer.enqueue(item);
      return;
    }
    const deferred = new Deferred<void>();
    this.pendingPushes.enqueue({ item, deferred });
    return deferred.promise;
  };

  get isDone(): boolean {
    return this.done;
  }
}
