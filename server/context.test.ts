import assert from "node:assert/strict";
import { test } from "node:test";
import { createConnNextPair } from "../dev_utils/asyncStreamPairToNext.ts";
import { handlers } from "../dev_utils/test-handlers.ts";
import { withTimeout } from "../dev_utils/timers.ts";
import { MqttConn } from "../mqttConn/mqttConn.ts";
import { MemoryPersistence } from "../persistence/memory/memoryPersistence.ts";
import type {
  ClientRegistrationResult,
  ExtPublishPacket,
} from "../persistence/persistence.ts";
import { MQTTLevel, PacketType } from "./deps.ts";
import { createConfiguration, QueueMode } from "./config.ts";
import type { ConfigurationInput } from "./config.ts";
import { Context, SessionState } from "./context.ts";

async function createConnectedContext(
  contextConfig: ConfigurationInput["context"] = {},
) {
  const persistence = await MemoryPersistence.start();
  const { input, output } = createConnNextPair();
  const client = new MqttConn({
    conn: output,
    protocolLevel: MQTTLevel.v4,
  });
  const context = new Context(
    createConfiguration({
      context: {
        maxInflightMessages: 1,
        ...contextConfig,
      },
    }),
    persistence,
    input,
    handlers,
  );
  context.clientId = "context-test-client";
  context.state = SessionState.connected;
  context.protocolLevel = MQTTLevel.v4;
  context.receiveMaximum = 1;
  context.mqttConn.codecOpts.protocolLevel = MQTTLevel.v4;
  context.preconnectTimer?.clear();
  await persistence.registerClient(
    context.clientId,
    context.dispatch.bind(context),
  );

  return { context, client, persistence };
}

function outgoingPacket(id: number): ExtPublishPacket {
  return {
    type: PacketType.publish,
    protocolLevel: MQTTLevel.v5,
    topic: `queue/${id}`,
    payload: new Uint8Array([id]),
    qos: 1,
    retain: false,
    id,
  };
}

async function storeAndDispatch(
  context: Context,
  persistence: MemoryPersistence,
  packet: ExtPublishPacket,
) {
  await persistence.addPendingOutgoingPacket(context.clientId!, packet);
  await context.dispatch(packet);
}

async function expectPublish(client: MqttConn, id: number) {
  const result = await withTimeout(client.next(), 100);
  assert.ok(result, `timed out waiting for packet ${id}`);
  assert.equal(result.done, false);
  if (!result.done) {
    assert.equal(result.value.type, PacketType.publish);
    if ("id" in result.value) {
      assert.equal(result.value.id, id);
    }
  }
}

test("queueing replaces stale entries without exceeding a limit of one", async (t) => {
  const { context, client, persistence } = await createConnectedContext({
    maxQueuedMessages: 1,
    queueStrategy: QueueMode.DiscardOldest,
  });
  t.after(async () => {
    await context.close(false);
    client.close();
  });

  await storeAndDispatch(context, persistence, outgoingPacket(1));
  await expectPublish(client, 1);
  await storeAndDispatch(context, persistence, outgoingPacket(2));

  await persistence.deletePendingOutgoingPacket(context.clientId!, 2);
  await storeAndDispatch(context, persistence, outgoingPacket(3));
  await storeAndDispatch(context, persistence, outgoingPacket(4));

  assert.deepEqual([...context.queuedPacketIds], [4]);
  assert.equal(
    await persistence.getPendingOutgoingPacket(context.clientId!, 3),
    null,
  );
});

test("acknowledging a queued packet dispatches the next queued packet", async (t) => {
  const { context, client, persistence } = await createConnectedContext({
    maxQueuedMessages: 2,
  });
  t.after(async () => {
    await context.close(false);
    client.close();
  });

  await storeAndDispatch(context, persistence, outgoingPacket(1));
  await expectPublish(client, 1);
  await storeAndDispatch(context, persistence, outgoingPacket(2));
  await storeAndDispatch(context, persistence, outgoingPacket(3));

  await context.processAck(1);
  await expectPublish(client, 2);
  await context.processAck(2);
  await expectPublish(client, 3);
});

test("oversized outgoing QoS packets do not consume an inflight slot", async (t) => {
  const { context, client, persistence } = await createConnectedContext();
  t.after(async () => {
    await context.close(false);
    client.close();
  });

  context.mqttConn.codecOpts.maxOutgoingPacketSize = 1;
  await storeAndDispatch(context, persistence, outgoingPacket(1));

  assert.equal(context.inflightPackets, 0);
  assert.equal(
    await persistence.getPendingOutgoingPacket(context.clientId!, 1),
    null,
  );
});

test("a connection closed during registration is not marked connected", async (t) => {
  const persistence = await MemoryPersistence.start();
  const { input, output } = createConnNextPair();
  const client = new MqttConn({ conn: output });
  const context = new Context(
    createConfiguration(),
    persistence,
    input,
    handlers,
  );
  const clientId = "closing-during-register";
  context.prepareConnect({
    type: PacketType.connect,
    protocolName: "MQTT",
    protocolLevel: MQTTLevel.v4,
    clientId,
    clean: false,
    keepAlive: 0,
  }, clientId);
  t.after(async () => {
    await context.close(false);
    client.close();
    Context.clientList.delete(clientId);
  });

  let markRegisterStarted!: () => void;
  const registerStarted = new Promise<void>((resolve) => {
    markRegisterStarted = resolve;
  });
  let finishRegister!: (result: ClientRegistrationResult) => void;
  persistence.registerClient = () =>
    new Promise((resolve) => {
      finishRegister = resolve;
      markRegisterStarted();
    });

  const connectPromise = context.connect();
  await registerStarted;
  await context.close(false);
  finishRegister({ existingSession: false });
  await connectPromise;

  assert.notEqual(context.state, SessionState.connected);
  assert.equal(Context.clientList.has(clientId), false);
});
