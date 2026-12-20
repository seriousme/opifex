import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "./client.ts";
import { ConnectionState } from "./ConnectionState.ts";
import { Context } from "./context.ts";
import { AuthenticationResult, MQTTLevel, PacketType } from "./deps.ts";
import type { ConnackPacket, PublishPacket } from "./deps.ts";
import { createMockConn } from "../dev_utils/mockConn.ts";
import { MqttConn } from "../mqttConn/mqttConn.ts";
import { MemoryStore } from "./store/memoryStore.ts";
import { handleConnack } from "./handlers/handleConnack.ts";

function createContext(maxOutgoingPacketSize = 1024): Context {
  const context = new Context(new MemoryStore(), new Client());
  context.connectionState = ConnectionState.connected;
  context.protocolLevel = MQTTLevel.v4;
  context.mqttConn = new MqttConn({
    conn: createMockConn([], new Uint8Array(1024)),
    protocolLevel: MQTTLevel.v4,
    maxOutgoingPacketSize,
  });
  return context;
}

function createPublishPacket(qos: 0 | 1): PublishPacket {
  return {
    type: PacketType.publish,
    protocolLevel: MQTTLevel.v4,
    topic: "test",
    payload: new Uint8Array([1]),
    qos,
    retain: false,
    dup: false,
  };
}

test("publish rejects and clears pending state when the packet is too large", async () => {
  const context = createContext(1);

  await assert.rejects(
    context.publish(createPublishPacket(1)),
    /packetTooLarge/,
  );

  assert.equal(context.store.pendingOutgoing.size, 0);
  assert.equal(context.unresolvedPublish.size, 0);
});

test("QoS 0 publish rejects when it cannot be sent", async () => {
  const context = new Context(new MemoryStore(), new Client());

  await assert.rejects(
    context.publish(createPublishPacket(0)),
    /client is not connected/,
  );
});

test("client stops retrying and rejects when its CONNECT packet is too large", async () => {
  class OversizedConnectClient extends Client {
    protected override createConn() {
      return Promise.resolve(createMockConn([], new Uint8Array(8192)));
    }
  }

  const client = new OversizedConnectClient();

  await assert.rejects(
    client.connect({
      numberOfRetries: 1,
      options: {
        protocolLevel: MQTTLevel.v4,
        username: "x".repeat(5000),
      },
    }),
    /CONNECT packet: packetTooLarge/,
  );
});

test("replayed pending publish rejects if sending fails after reconnect", async () => {
  const context = new Context(new MemoryStore(), new Client());
  const pendingPublish = context.publish(createPublishPacket(1));
  while (context.store.pendingOutgoing.size === 0) {
    await Promise.resolve();
  }

  context.protocolLevel = MQTTLevel.v4;
  context.mqttConn = new MqttConn({
    conn: createMockConn([], new Uint8Array(1024)),
    protocolLevel: MQTTLevel.v4,
    maxOutgoingPacketSize: 1,
  });

  await handleConnack(context, {
    type: PacketType.connack,
    protocolLevel: MQTTLevel.v4,
    sessionPresent: false,
    returnCode: AuthenticationResult.ok,
  } as ConnackPacket);

  await assert.rejects(pendingPublish, /packetTooLarge/);
  assert.equal(context.store.pendingOutgoing.size, 0);
  assert.equal(context.unresolvedPublish.size, 0);
});

test("terminal connection failure rejects pending publish operations", async () => {
  class FailingClient extends Client {
    protected override createConn(): Promise<never> {
      return Promise.reject(new Error("connection failed"));
    }
  }

  const client = new FailingClient();
  const pendingPublish = client.publish(createPublishPacket(1));
  const connecting = client.connect({ numberOfRetries: 1 });

  await assert.rejects(connecting, /connection failed/);
  await assert.rejects(pendingPublish, /connection failed/);
});
