import {
  Deferred,
  logger,
  MqttConn,
  MQTTLevel,
  PacketType,
  Timer,
} from "./deps.ts";
import type {
  AnyPacket,
  AuthenticationResult,
  ConnectPacket,
  ConnNext,
  PacketId,
  ProtocolLevel,
  PublishPacket,
  ReasonCode,
  ReturnCodes,
  Store,
  SubscribePacket,
  UnsubscribePacket,
} from "./deps.ts";

import { handlePacket } from "./handlers/handlePacket.ts";
import { ConnectionState } from "./ConnectionState.ts";
import type { Client } from "./client.ts";
import { assert } from "../utils/assert.ts";
import type { SendResult } from "../mqttConn/mqttConn.ts";

/**
 * packets not allowed during authentication
 */
function blockedDuringAuthentication(pktType: PacketType) {
  return (
    pktType === PacketType.publish ||
    pktType === PacketType.subscribe ||
    pktType === PacketType.unsubscribe
  );
}

/** Possible results from authHandler */
export type AuthenticatedResult = {
  reasonCode: ReasonCode;
  reasonString?: string;
  authData?: Uint8Array;
};

export class Context {
  mqttConn?: MqttConn;
  #connectionState: ConnectionState;
  protocolLevel: ProtocolLevel;
  pingTimer?: Timer;
  unresolvedConnect?: Deferred<AuthenticationResult>;
  unresolvedPublish: Map<PacketId, Deferred<void>>;
  unresolvedSubscribe: Map<PacketId, Deferred<ReturnCodes>>;
  unresolvedUnSubscribe: Map<PacketId, Deferred<void>>;
  store: Store;
  #client: Client;

  constructor(store: Store, client: Client) {
    this.#client = client;
    this.store = store;
    this.#connectionState = ConnectionState.offline;
    this.protocolLevel = MQTTLevel.unknown;
    this.unresolvedPublish = new Map();
    this.unresolvedSubscribe = new Map();
    this.unresolvedUnSubscribe = new Map();
  }

  get connectionState(): ConnectionState {
    return this.#connectionState;
  }

  set connectionState(state: ConnectionState) {
    this.#connectionState = state;
    switch (state) {
      case "connected":
        queueMicrotask(this.#client.onConnected);
        break;
      case "disconnected":
        queueMicrotask(this.#client.onDisconnected);
        break;
    }
  }

  authHandler(
    _ctx: Context,
    authMethod: string,
    authData: Uint8Array,
  ): AuthenticatedResult | Promise<AuthenticatedResult> {
    return this.#client.onAuth(authMethod, authData);
  }

  setPingTimer(interval: number) {
    if (this.pingTimer) {
      this.pingTimer.clear();
    }
    this.pingTimer = new Timer(
      this.sendPing.bind(this),
      interval * 1000,
      true,
    );
  }

  async connect(packet: ConnectPacket) {
    this.connectionState = ConnectionState.connecting;
    if (packet.protocolLevel === MQTTLevel.unknown) {
      packet.protocolLevel = MQTTLevel.v4;
    }
    this.protocolLevel = packet.protocolLevel;
    const result = await this.mqttConn?.send(packet);
    if (!result?.sent) {
      const error = new Error(
        `Failed to send MQTT CONNECT packet: ${
          result?.reason ?? "connection unavailable"
        }`,
      );
      if (result?.reason === "packetTooLarge") {
        this.connectionState = ConnectionState.disconnecting;
        this.unresolvedConnect?.reject(error);
      }
      throw error;
    }
    const keepAlive = packet.keepAlive || 0;
    if (keepAlive > 0) {
      this.setPingTimer(keepAlive);
    }
  }

  async disconnect() {
    if (
      this.connectionState !== ConnectionState.connected &&
      this.connectionState !== ConnectionState.authenticating
    ) {
      throw "Not connected";
    }
    if (this.mqttConn) {
      this.connectionState = ConnectionState.disconnecting;
      await this.mqttConn.send({
        type: PacketType.disconnect,
        protocolLevel: this.protocolLevel,
      });
      this.mqttConn.close();
      this.protocolLevel = MQTTLevel.unknown;
    }
  }

  async send(packet: AnyPacket): Promise<SendResult | undefined> {
    logger.debug("client.ctx.send", this.#connectionState, { packet });
    if (this.mqttConn && !this.mqttConn.isClosed) {
      if (this.connectionState === ConnectionState.connected) {
        return await this.sendPacket(packet);
      }
      if (
        this.connectionState === ConnectionState.connecting &&
        packet.type === PacketType.auth
      ) {
        return await this.sendPacket(packet);
      }
      if (
        this.connectionState === ConnectionState.authenticating &&
        !blockedDuringAuthentication(packet.type)
      ) {
        return await this.sendPacket(packet);
      }
    }
    logger.debug("not connected");
    this.pingTimer?.clear();
    return undefined;
  }

  private async sendPacket(packet: AnyPacket): Promise<SendResult> {
    const conn = this.mqttConn;
    if (!conn || conn.isClosed) {
      return { sent: false, reason: "connectionClosed" };
    }
    const result = await conn.send(packet);
    if (
      !result.sent &&
      result.reason !== "connectionClosed"
    ) {
      const size = result.size === undefined ? "" : ` (${result.size} bytes)`;
      throw new Error(`Failed to send MQTT packet: ${result.reason}${size}`);
    }
    if (result.sent) {
      this.pingTimer?.reset();
    }
    return result;
  }

  sendPing() {
    this.send({
      type: PacketType.pingreq,
      protocolLevel: this.protocolLevel,
    });
  }

  async handleConnection(
    conn: ConnNext,
    connectPacket: ConnectPacket,
  ): Promise<boolean> {
    this.mqttConn = new MqttConn({ conn });
    this.mqttConn.codecOpts.protocolLevel = connectPacket.protocolLevel;
    try {
      logger.debug("Send connect packet", connectPacket);
      await this.connect(connectPacket);
      logger.debug("Accepting packets");
      for await (const packet of this.mqttConn) {
        await handlePacket(this, packet);
      }
      logger.debug("No more packets");
    } catch (err) {
      assert(
        err instanceof Error,
        `Caught something that is not an instance of Error: ${err}`,
      );
      queueMicrotask(() => this.#client.onError(err));
      logger.debug("error", err);
      if (!this.mqttConn.isClosed) {
        this.mqttConn.close();
      }
    }
    if (this.connectionState === ConnectionState.disconnecting) {
      return false;
    }
    return true;
  }

  close() {
    logger.debug("closing connection");
    this.connectionState = ConnectionState.disconnected;
    this.pingTimer?.clear();
  }

  failPendingOperations(error: Error): void {
    for (
      const unresolved of [
        this.unresolvedPublish,
        this.unresolvedSubscribe,
        this.unresolvedUnSubscribe,
      ]
    ) {
      for (const deferred of unresolved.values()) {
        deferred.reject(error);
      }
      unresolved.clear();
    }
  }

  failPendingOperation(id: PacketId, error: Error): void {
    this.store.pendingOutgoing.delete(id);
    this.store.pendingAckOutgoing.delete(id);

    let hasWaitingCaller = false;
    for (
      const unresolved of [
        this.unresolvedPublish,
        this.unresolvedSubscribe,
        this.unresolvedUnSubscribe,
      ]
    ) {
      const deferred = unresolved.get(id);
      if (deferred) {
        unresolved.delete(id);
        deferred.reject(error);
        hasWaitingCaller = true;
      }
    }

    if (!hasWaitingCaller) {
      queueMicrotask(() => this.#client.onError(error));
    }
  }

  async receivePublish(packet: PublishPacket) {
    await this.#client.onPacket(packet);
  }

  async publish(packet: PublishPacket): Promise<void> {
    const qos = packet.qos || 0;
    if (qos === 0) {
      packet.id = 0;
      const result = await this.send(packet);
      if (!result?.sent) {
        throw new Error(
          `QoS 0 publish was not sent: ${
            result?.reason ?? "client is not connected"
          }`,
        );
      }
      return;
    }
    packet.id = await this.store.nextId();
    this.store.pendingOutgoing.set(packet.id, packet);
    const deferred = new Deferred<void>();
    this.unresolvedPublish.set(packet.id, deferred);
    try {
      await this.send(packet);
    } catch (error) {
      this.store.pendingOutgoing.delete(packet.id);
      this.unresolvedPublish.delete(packet.id);
      throw error;
    }
    return deferred.promise;
  }

  async subscribe(packet: SubscribePacket): Promise<ReturnCodes> {
    packet.id = await this.store.nextId();
    this.store.pendingOutgoing.set(packet.id, packet);
    const deferred = new Deferred<ReturnCodes>();
    this.unresolvedSubscribe.set(packet.id, deferred);
    try {
      await this.send(packet);
    } catch (error) {
      this.store.pendingOutgoing.delete(packet.id);
      this.unresolvedSubscribe.delete(packet.id);
      throw error;
    }
    return deferred.promise;
  }

  async unsubscribe(packet: UnsubscribePacket): Promise<void> {
    packet.id = await this.store.nextId();
    this.store.pendingOutgoing.set(packet.id, packet);
    const deferred = new Deferred<void>();
    this.unresolvedUnSubscribe.set(packet.id, deferred);
    try {
      await this.send(packet);
    } catch (error) {
      this.store.pendingOutgoing.delete(packet.id);
      this.unresolvedUnSubscribe.delete(packet.id);
      throw error;
    }
    return deferred.promise;
  }

  receivePuback(id: PacketId, error?: Error): boolean {
    const unresolvedMap = this.unresolvedPublish;
    if (unresolvedMap.has(id)) {
      const deferred = unresolvedMap.get(id);
      unresolvedMap.delete(id);
      if (error) {
        deferred?.reject(error);
      } else {
        deferred?.resolve();
      }
      return true;
    }
    return false;
  }

  // just an alias to clarify protocol flow
  receivePubcomp(id: PacketId, error?: Error): boolean {
    return this.receivePuback(id, error);
  }

  receiveSuback(id: PacketId, returnCodes: ReturnCodes): boolean {
    const unresolvedMap = this.unresolvedSubscribe;
    if (unresolvedMap.has(id)) {
      const deferred = unresolvedMap.get(id);
      unresolvedMap.delete(id);
      deferred?.resolve(returnCodes);
      return true;
    }
    return false;
  }

  receiveUnsuback(id: PacketId): boolean {
    const unresolvedMap = this.unresolvedUnSubscribe;
    if (unresolvedMap.has(id)) {
      const deferred = unresolvedMap.get(id);
      unresolvedMap.delete(id);
      deferred?.resolve();
      return true;
    }
    return false;
  }
}
