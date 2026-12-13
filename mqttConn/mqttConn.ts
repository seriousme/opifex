/**
 * @module mqttConn
 */

import type {
  AnyPacket,
  CodecOpts,
  LengthDecoderResult,
} from "../mqttPacket/mod.ts";

import {
  decodePayload,
  encode,
  getLengthDecoder,
  MQTTLevel,
  PacketType,
} from "../mqttPacket/mod.ts";

import { assert } from "../utils/mod.ts";
import type { ConnNext } from "../connNext/connNext.ts";

/**
 * Common MQTT connection error messages
 */
export const MqttConnError = {
  invalidPacket: "Invalid Packet",
  packetTooLarge: "Packet too large",
  connectPacketTooLarge: "Connect Packet too large",
  UnexpectedEof: "Unexpected EOF",
} as const;

const DEFAULT_MAX_PACKETSIZE = 4 * 1024; // 4Kb

export type SendResult =
  | { sent: true }
  | {
    sent: false;
    reason: "packetTooLarge" | "connectionClosed" | "backpressure";
    size?: number;
  };

class PacketChunkReader {
  private chunks: Uint8Array[] = [];
  private chunkOffset = 0;
  private conn: ConnNext;

  constructor(conn: ConnNext) {
    this.conn = conn;
  }

  private getBufferedBytes(): number {
    let total = 0;
    for (let index = 0; index < this.chunks.length; index++) {
      total += index === 0
        ? this.chunks[index]!.byteLength - this.chunkOffset
        : this.chunks[index]!.byteLength;
    }
    return total;
  }

  async readExact(length: number): Promise<Uint8Array | null> {
    if (length === 0) return new Uint8Array(0);

    while (this.getBufferedBytes() < length) {
      const chunk = await this.conn.read();
      if (chunk === null || chunk.byteLength === 0) return null;
      this.chunks.push(chunk);
    }

    if (this.chunks.length === 1) {
      const chunk = this.chunks[0]!;
      const available = chunk.byteLength - this.chunkOffset;
      if (length <= available) {
        const start = this.chunkOffset;
        const end = start + length;
        if (length === available) {
          this.chunks.shift();
          this.chunkOffset = 0;
        } else {
          this.chunkOffset = end;
        }
        return chunk.subarray(start, end);
      }
    }

    const result = new Uint8Array(length);
    let resultOffset = 0;
    while (resultOffset < length && this.chunks.length > 0) {
      const chunk = this.chunks[0]!;
      const available = chunk.byteLength - this.chunkOffset;
      const bytesToCopy = Math.min(length - resultOffset, available);
      result.set(
        chunk.subarray(
          this.chunkOffset,
          this.chunkOffset + bytesToCopy,
        ),
        resultOffset,
      );
      resultOffset += bytesToCopy;

      if (bytesToCopy === available) {
        this.chunks.shift();
        this.chunkOffset = 0;
      } else {
        this.chunkOffset += bytesToCopy;
      }
    }
    return result;
  }
}

/**
 * Read a complete MQTT packet from the connection
 * @param conn Connection to read from
 * @param codecOpts the CodecOpts
 * @returns Decoded MQTT packet
 * @throws Error if packet is invalid or too large
 */
export async function readPacket(
  conn: ConnNext,
  codecOpts: CodecOpts,
  maxConnectPacketSize: number,
  reader: PacketChunkReader = new PacketChunkReader(conn),
): Promise<AnyPacket> {
  // fixed header is 1 byte of type + flags
  // + a maximum of 4 bytes to encode the remaining length
  const decodeLength = getLengthDecoder();
  const firstByteBuffer = await reader.readExact(1);
  assert(firstByteBuffer !== null, MqttConnError.UnexpectedEof);
  const firstByte = firstByteBuffer[0] || 0;
  const isConnect = (firstByte >> 4) === 1;
  let result: LengthDecoderResult;
  do {
    const lengthByteBuffer = await reader.readExact(1);
    assert(lengthByteBuffer !== null, MqttConnError.UnexpectedEof);
    result = decodeLength(lengthByteBuffer[0] || 0);
  } while (!result.done);

  const remainingLength = result.length;
  if (isConnect) {
    assert(
      remainingLength < maxConnectPacketSize - 1,
      MqttConnError.connectPacketTooLarge,
    );
  }
  const maxIncomingPacketSize = codecOpts.maxIncomingPacketSize;
  assert(
    remainingLength < maxIncomingPacketSize - 1,
    MqttConnError.packetTooLarge,
  );
  // read the rest of the packet without consuming other packets from the stream
  const packetBuf = await reader.readExact(remainingLength);
  assert(packetBuf !== null, MqttConnError.UnexpectedEof);
  const packet = decodePayload(firstByte, packetBuf, codecOpts);
  assert(packet !== null, MqttConnError.UnexpectedEof);
  return packet;
}

/**
 * MQTT Connection class
 */
export class MqttConn {
  /** Underlying connection */
  readonly conn: ConnNext;
  /** Maximum Connect packet size */
  readonly maxConnectPacketSize: number;
  /** codecOpts */
  codecOpts: CodecOpts;
  private packetReader: PacketChunkReader;
  /** Reason for connection closure if any */
  private _reason: string | undefined = undefined;
  /** Whether connection is closed */
  private _isClosed = false;

  /**
   * Create new MQTT connection
   * @param options Connection options
   * @param options.conn Underlying socket connection
   * @param options.maxConnectPacketSize Maximum allowed connect packet size
   * @param options.maxIncomingPacketSize Maximum allowed incoming packet size
   * @param options.maxOutGoingPacketSize Maximum allowed outgoing packet size
   * @param options.protocolLevel Supported protocolLevel
   */
  constructor(
    options:
      & { conn: ConnNext; maxConnectPacketSize?: number }
      & Partial<CodecOpts>,
  ) {
    this.conn = options.conn;
    this.maxConnectPacketSize = options.maxConnectPacketSize ??
      DEFAULT_MAX_PACKETSIZE;
    this.codecOpts = {
      maxIncomingPacketSize: options.maxIncomingPacketSize ??
        DEFAULT_MAX_PACKETSIZE,
      maxOutgoingPacketSize: options.maxOutgoingPacketSize ??
        DEFAULT_MAX_PACKETSIZE,
      protocolLevel: options.protocolLevel ?? MQTTLevel.unknown,
    };
    this.packetReader = new PacketChunkReader(this.conn);
  }

  /** Get reason for connection closure */
  get reason(): string | undefined {
    return this._reason;
  }

  /** Get remoteAddress */
  get remoteAddress(): string {
    if (this.conn.remoteAddr?.transport === "tcp") {
      return this.conn.remoteAddr.hostname;
    }
    return "unknown";
  }

  /**
   * Returns incoming MQTT packages until the connection is closed. Note that
   * the connection will close automatically upon receiving an invalid packet.
   *
   * @returns a Promise that resolves to AnyPacket if the connection is open
   *          and working nominally, undefined otherwise.
   */
  async #receive(): Promise<AnyPacket | undefined> {
    if (!this._isClosed) {
      try {
        return await readPacket(
          this.conn,
          this.codecOpts,
          this.maxConnectPacketSize,
          this.packetReader,
        );
      } catch (err) {
        if (err instanceof Error) {
          if (err.name === "PartialReadError") {
            err.message = MqttConnError.UnexpectedEof;
          }
          this._reason = err.message;
        }
        // packet too large, malformed packet or connection closed.
        this.close();
        return undefined;
      }
    }
    return Promise.resolve(undefined);
  }

  /** Return next packet. */
  async next(): Promise<IteratorResult<AnyPacket>> {
    const packet = await this.#receive();

    if (packet !== undefined) {
      return { value: packet, done: false };
    }

    return { value: undefined, done: true };
  }

  /** Async iterator. */
  [Symbol.asyncIterator](): this {
    return this;
  }

  /*
   * Send an MQTT packet
   * @param data Packet to send
   */
  async send(data: AnyPacket): Promise<SendResult> {
    if (!this._isClosed) {
      try {
        if (
          "qos" in data &&
          data.type === PacketType.publish &&
          data.qos === 0 &&
          (!this.conn.canWrite)
        ) {
          return { sent: false, reason: "backpressure" };
        }

        const encoded = encode(data, this.codecOpts);
        if (encoded.byteLength > this.codecOpts.maxOutgoingPacketSize) {
          return {
            sent: false,
            reason: "packetTooLarge",
            size: encoded.byteLength,
          };
        }
        await this.conn.write(encoded);
        return { sent: true };
      } catch (err) {
        if (err instanceof Error) {
          this._reason = err.message;
        }
        this.close();
      }
    }
    return { sent: false, reason: "connectionClosed" };
  }

  /** Whether connection is closed */
  get isClosed(): boolean {
    return this._isClosed;
  }

  /** Close the connection */
  close(): void {
    if (this.isClosed) return;
    try {
      this.conn.close();
    } catch (e) {
      console.error(e);
    } finally {
      this._isClosed = true;
    }
  }
}
