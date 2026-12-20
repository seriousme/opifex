import {
  Deferred,
  logger,
  MemoryStore,
  MQTTLevel,
  PacketType,
  ReasonCode,
} from "./deps.ts";

import type {
  AuthenticationResult,
  ConnectPacket,
  ConnNext,
  ProtocolLevel,
  PublishPacket,
  Store,
  SubscribePacket,
} from "./deps.ts";

import { noop } from "../utils/mod.ts";

import { Context } from "./context.ts";
import type { AuthenticatedResult } from "./context.ts";
import type { ConnectionState } from "./ConnectionState.ts";
import { BufferedAsyncIterable } from "./deps.ts";

/**
 * Generates a random client ID with the given prefix
 * @param prefix - The prefix to use for the client ID
 * @returns A string containing the prefix followed by a random number
 */
function generateClientId(prefix: string): string {
  return `${prefix}-${Math.random().toString().slice(-10)}`;
}

/** All properties of a connect packet, except for type and protocol name */
export type ConnectOptions = Omit<
  ConnectPacket,
  "type" | "protocolName"
>;

/** ConnectParameters define how to connect */
export type ConnectParameters = {
  /** the URL to connect to */
  url?: URL | undefined;
  /** any CA Certs to trust */
  caCerts?: string[] | undefined;
  /** the clients certificate */
  cert?: string | undefined;
  /** the clients private key*/
  key?: string | undefined;
  /** number of retries before stopping connection attempts */
  numberOfRetries?: number | undefined;
  /** maximum size of receive buffer, only used by webSockets for now */
  maxBufferSize?: number | undefined;
  /** connect options */
  options?: ConnectOptions | undefined;
};

/** PublishParameters define how a message should be published */
export type PublishParameters = Omit<
  PublishPacket,
  "type" | "id" | "protocolLevel"
>;
/** SubscribeParameters define how to subscribe to a topic */
export type SubscribeParameters = Omit<
  SubscribePacket,
  "type" | "id" | "protocolLevel"
>;

/**
 * Implements exponential backoff sleep with optional randomization
 * based on https://dthain.blogspot.com/2009/02/exponential-backoff-in-distributed.html
 * @param random - Whether to add randomization to the delay
 * @param attempt - The attempt number (used to calculate delay)
 * @returns Promise that resolves after the calculated delay
 */
function backOffSleep(random: boolean, attempt: number): Promise<void> {
  const factor = 1.5;
  const min = 1000;
  const max = 5000;
  const randomness = 1 + (random ? Math.random() : 0);
  const delay = Math.floor(
    Math.min(randomness * min * (factor ** attempt), max),
  );
  logger.debug({ delay });
  return new Promise((resolve) => setTimeout(resolve, delay));
}

/** the default MQTT URL to connect to */
export const DEFAULT_URL = "mqtt://localhost:1883/";
/** the default protocol level to connect with*/
export const DEFAULT_PROTOCOLLEVEL = MQTTLevel.v4 as ProtocolLevel;
/** the default keepalive time */
export const DEFAULT_KEEPALIVE = 60; // 60 seconds
const DEFAULT_RETRIES = 3; // on first connect
const CLIENTID_PREFIX = "opifex"; // on first connect

// convert an ErrorEvent into an Error
// NodeJS does not know ErrorEvent
function normalizeError(err: unknown): Error {
  if (typeof ErrorEvent !== "undefined" && err instanceof ErrorEvent) {
    return new Error(err.message);
  }

  if (err instanceof Error) {
    return err;
  }

  throw err;
}

/**
 * The Client class provides an MQTT Client that can be used to connect to
 * a MQTT broker and publish/subscribe messages.
 *
 * The Client class is not meant to be used directly, but
 * instead should be subclassed and the subclass should
 * override the createConn() method to provide a
 * connection type that is supported by the subclass.
 */
export class Client {
  /** callback to handle v5 extended authentication, see /examples folder */
  public onAuth: (
    authMethod: string,
    authData: Uint8Array,
  ) => AuthenticatedResult = () => {
    return {
      reasonCode: ReasonCode.badAuthenticationMethod,
      reasonString: "No authentication method configured",
    };
  };
  /** callback for errors */
  public onError: (err: Error) => void = noop;
  /** callback for publish packets */
  public onPacket: (pkt: PublishPacket) => void | Promise<void> = noop;
  /** callback once connected */
  public onConnected: () => void = noop;
  /** callback once disconnected */
  public onDisconnected: () => void = noop;
  /** callback when reconnecting */
  public onReconnecting: () => void = noop;

  /** clientId prefix used when automatically generating a client Id */
  protected clientIdPrefix = CLIENTID_PREFIX;
  /** number of times to retry connect */
  protected numberOfRetries = DEFAULT_RETRIES;
  /** the URL to connect to */
  protected connectUrl: URL = new URL(DEFAULT_URL);
  /** the keepAlive value in number of seconds */
  protected keepAlive = DEFAULT_KEEPALIVE;
  /** the requested protocol level */
  protected protocolLevel = DEFAULT_PROTOCOLLEVEL;
  /** try auto reconnect if connection is lost */
  protected autoReconnect = true;
  /** any CA Certs to trust */
  protected caCerts?: string[] | undefined;
  /** the clients certificate */
  protected cert?: string | undefined;
  /** the clients private key*/
  protected key?: string | undefined;
  /** the MQTT clientId */
  protected clientId: string;
  /** the maximum number of bytes buffered by a ws/wss client */
  protected maxBufferSize: number | undefined;
  private ctx: Context;
  private connectPacket?: ConnectPacket;

  /**
   * Creates a new MQTT client instance
   */
  constructor(store?: Store) {
    const cStore = store ? store : new MemoryStore();
    this.ctx = new Context(cStore, this);
    this.clientId = generateClientId(this.clientIdPrefix);
  }

  /**
   * Current connection state
   * @returns connectionState as ConnectionState
   */
  public get connectionState(): ConnectionState {
    return this.ctx.connectionState;
  }

  /**
   * Current configured connection URL
   * @returns URL object
   */
  public get url(): URL {
    return this.connectUrl;
  }

  /**
   * Placeholder for MQTT, override in subclass
   * @param _hostname
   * @param _port
   */
  protected connectMQTT(
    _hostname: string,
    _port: number,
  ): Promise<ConnNext> {
    throw new Error(`Unsupported protocol: mqtt`);
  }

  /**
   * Connect using MQTT over TLS
   * @param hostname the name of the host to connect to
   * @param port the port number
   * @param caCerts the CA certificates to trust
   * @param cert the clients certificate
   * @param key the clients private key
   * @returns a ConnNext object
   */
  protected connectMQTTS(
    _hostname: string,
    _port: number,
    _caCerts?: string[],
    _cert?: string,
    _key?: string,
  ): Promise<ConnNext> {
    throw new Error(`Unsupported protocol: mqtts`);
  }

  /**
   * Creates a new connection to the MQTT broker
   * Override this in a subclass if you need other protocols
   * @returns Promise resolving to a ConnNext connection
   */
  protected createConn(): Promise<ConnNext> {
    // if you need to support alternative connection types just
    // overload this method in your subclass
    const { protocol, hostname, port: portStr } = this.connectUrl;
    const port = Number(portStr);
    const caCerts = this.caCerts;
    const cert = this.cert;
    const key = this.key;

    if (protocol === "mqtts:") {
      return this.connectMQTTS(hostname, port, caCerts, cert, key);
    }
    if (protocol === "mqtt:") {
      return this.connectMQTT(hostname, port);
    }
    throw new Error(`Unsupported protocol: ${protocol}`);
  }

  /**
   * Handles the connection process including retries and reconnection
   * @returns Promise that resolves when connection is established or fails
   */
  private async doConnect(): Promise<void> {
    if (!this.connectPacket) {
      return;
    }

    let isReconnect = false;
    let attempt = 1;
    let lastMessage = new Error();
    let tryConnect = true;
    while (tryConnect) {
      logger.debug(
        isReconnect ? "reconnecting, attempt" : "connecting, attempt",
        attempt,
      );
      try {
        const conn = await this.createConn();
        // if we get this far we have a connection
        tryConnect =
          (await this.ctx.handleConnection(conn, this.connectPacket)) &&
          this.autoReconnect;
        logger.debug({ tryConnect });
        isReconnect = true;
        this.connectPacket.clean = false;
        this.ctx.close();
      } catch (err) {
        const normalizedErr = normalizeError(err);
        queueMicrotask(() => this.onError(normalizedErr));
        lastMessage = normalizedErr;
        logger.debug({ lastMessage });
      }

      logger.debug("tryConnect", {
        tryConnect,
        isReconnect,
        attempt,
        retries: this.numberOfRetries,
      });

      if (tryConnect && (isReconnect || (attempt < this.numberOfRetries))) {
        await backOffSleep(true, attempt);
        if (!isReconnect) {
          attempt++;
        }
        queueMicrotask(this.onReconnecting);
      } else {
        tryConnect = false;
      }
    }

    if (isReconnect === false) {
      this.ctx.unresolvedConnect?.reject(lastMessage);
    }
    this.ctx.failPendingOperations(
      lastMessage.message ? lastMessage : new Error("Client disconnected"),
    );
  }

  /**
   * Connects to the MQTT broker
   * @param params - Connection parameters
   * @returns Promise resolving to authentication result
   */
  connect(params: ConnectParameters = {}): Promise<AuthenticationResult> {
    this.connectUrl = params?.url || this.connectUrl;
    this.numberOfRetries = params.numberOfRetries ?? this.numberOfRetries;
    this.caCerts = params?.caCerts;
    this.cert = params?.cert;
    this.key = params?.key;
    this.maxBufferSize = params?.maxBufferSize;
    const options = Object.assign(
      {
        keepAlive: this.keepAlive,
        clientId: this.clientId,
        protocolLevel: this.protocolLevel,
      },
      params?.options,
    );
    this.connectPacket = {
      type: PacketType.connect,
      ...options,
    };
    const deferred = new Deferred<AuthenticationResult>();
    this.ctx.unresolvedConnect = deferred;
    this.doConnect();
    return deferred.promise;
  }

  /**
   * Disconnects from the MQTT broker
   * @returns Promise that resolves when disconnected
   */
  async disconnect(): Promise<void> {
    await this.ctx.disconnect();
  }

  /**
   * Publishes a message to the MQTT broker
   * @param params - Publish parameters including topic and payload
   * @returns Promise that resolves when published
   * @throws If the message cannot be sent or the broker rejects it
   */
  async publish(params: PublishParameters): Promise<void> {
    const packet: PublishPacket = {
      type: PacketType.publish,
      protocolLevel: this.ctx.protocolLevel,
      ...params,
    };
    await this.ctx.publish(packet);
  }

  /**
   * Subscribes to topics on the MQTT broker
   * @param params - Subscribe parameters including topics
   * @returns Promise that resolves when subscribed
   */
  async subscribe(params: SubscribeParameters): Promise<void> {
    const packet: SubscribePacket = {
      type: PacketType.subscribe,
      id: 0, //placeholder
      protocolLevel: this.ctx.protocolLevel,
      ...params,
    };
    await this.ctx.subscribe(packet);
  }

  /**
   * Gets an async iterator for received messages
   * Packet processing pauses when the message buffer is full until the
   * consumer reads more messages.
   * @returns AsyncGenerator yielding received publish packets
   */
  messages(): AsyncIterable<PublishPacket> {
    const bufferedIterable = new BufferedAsyncIterable<PublishPacket>();
    this.onPacket = bufferedIterable.push;
    return bufferedIterable;
  }
}
