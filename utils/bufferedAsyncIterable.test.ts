import { test } from "node:test";
import assert from "node:assert";
import { BufferedAsyncIterable } from "./bufferedAsyncIterable.ts";

test("should initialize with correct default state", () => {
  const iterable = new BufferedAsyncIterable<number>();
  assert.strictEqual(iterable.isDone, false);
});

test("should handle immediate push and pull via next()", () => {
  const iterable = new BufferedAsyncIterable<string>();

  iterable.push("hello");
  const result = iterable.next();

  assert.strictEqual(result, "hello");
});

test("should resolve a pending next() call when data is pushed later", async () => {
  const iterable = new BufferedAsyncIterable<number>();

  const pendingPromise = iterable.next() as Promise<number>;

  // The promise should resolve once we push data
  iterable.push(42);

  const result = await pendingPromise;
  assert.strictEqual(result, 42);
});

test("should work correctly with for-await-of loop", async () => {
  const iterable = new BufferedAsyncIterable<number>();
  const items: number[] = [];

  iterable.push(1);
  iterable.push(2);

  // Read items asynchronously
  const consumer = async () => {
    try {
      for await (const item of iterable) {
        items.push(item);
      }
    } catch (err) {
      // Expecting a 'Closed' error to break the loop when close() is called
      assert.match((err as Error).message, /closed/i);
    }
  };

  const consumerPromise = consumer();

  // Allow the event loop to process the items, then close the iterable
  await new Promise((resolve) => setTimeout(resolve, 10));
  iterable.close();

  await consumerPromise;

  assert.deepStrictEqual(items, [1, 2]);
});

test("should reject pending promises and throw when closed", async () => {
  const iterable = new BufferedAsyncIterable<number>();

  const pendingPromise = iterable.next() as Promise<number>;

  iterable.close("custom close reason");

  // The outstanding promise should now reject
  await assert.rejects(pendingPromise, /custom close reason/);

  // Subsequent calls to next() should instantly throw
  assert.throws(() => iterable.next(), /Closed/);
});

test("should apply backpressure until a buffered item is consumed", async () => {
  const iterable = new BufferedAsyncIterable<number>(1);
  iterable.push(1);
  const backpressurePromise = iterable.push(2);
  assert.ok(backpressurePromise instanceof Promise);

  let pushCompleted = false;
  void backpressurePromise.then(() => {
    pushCompleted = true;
  });
  await Promise.resolve();
  assert.strictEqual(pushCompleted, false);

  assert.strictEqual(iterable.next(), 1);
  await backpressurePromise;
  assert.strictEqual(iterable.next(), 2);
});

test("should preserve order with multiple producers waiting for capacity", async () => {
  const iterable = new BufferedAsyncIterable<number>(1);
  iterable.push(1);
  const secondPush = iterable.push(2);
  const thirdPush = iterable.push(3);

  assert.ok(secondPush instanceof Promise);
  assert.ok(thirdPush instanceof Promise);

  assert.strictEqual(iterable.next(), 1);
  await secondPush;
  assert.strictEqual(iterable.next(), 2);
  await thirdPush;
  assert.strictEqual(iterable.next(), 3);
});

test("should reject blocked producers when closed", async () => {
  const iterable = new BufferedAsyncIterable<number>(1);
  iterable.push(1);
  const blockedPush = iterable.push(2);

  assert.ok(blockedPush instanceof Promise);
  iterable.close("stopped");

  await assert.rejects(blockedPush, /stopped/);
  assert.throws(() => iterable.push(3), /stopped/);
});

test("should reject a non-positive buffer size", () => {
  assert.throws(() => new BufferedAsyncIterable<number>(0), RangeError);
});
