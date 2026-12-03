/**
 * A WebSocket client for Node before 22, which has none built in: just what lib/realtime.ts uses (text messages,
 * ping and close, RFC 6455) over node:net and node:tls, so the CLI keeps no dependencies. Where the runtime has its own
 * WebSocket (Node 22 and later, Bun), realtime.ts uses that one.
 */

import { createHash, randomBytes } from "node:crypto";
import { connect as connectTcp, isIP, type Socket } from "node:net";
import { connect as connectTls } from "node:tls";

/** The part of the standard WebSocket that realtime.ts uses, and this client has. */
export interface SocketLike {
	readonly readyState: number;
	onopen: (() => void) | null;
	onerror: ((event: unknown) => void) | null;
	onmessage: ((event: { data: unknown }) => void) | null;
	onclose: (() => void) | null;
	send(data: string): void;
	close(): void;
}

/** The standard readyState values. */
export const CONNECTING = 0;
export const OPEN = 1;
const CLOSING = 2;
const CLOSED = 3;

/** RFC 6455 §1.3: the server proves it speaks WebSocket by hashing the client's key with this. */
const ACCEPT_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
/** A handshake answer longer than this is not a WebSocket server's. */
const MAX_HEAD = 16_384;

export class NodeWebSocket implements SocketLike {
	readyState = CONNECTING;
	onopen: SocketLike["onopen"] = null;
	onerror: SocketLike["onerror"] = null;
	onmessage: SocketLike["onmessage"] = null;
	onclose: SocketLike["onclose"] = null;
	private socket: Socket;
	private buffer: Buffer = Buffer.alloc(0);
	/** The frames of a message that came in pieces, until its last one. */
	private pieces: Buffer[] = [];

	constructor(url: string) {
		const target = new URL(url);
		const secure = target.protocol === "wss:" || target.protocol === "https:";
		const host = target.hostname.replace(/^\[|\]$/g, "");
		const port = Number(target.port) || (secure ? 443 : 80);
		const key = randomBytes(16).toString("base64");
		const accept = createHash("sha1").update(`${key}${ACCEPT_GUID}`).digest("base64");
		this.socket = secure
			? connectTls({ host, port, servername: isIP(host) ? undefined : host, ALPNProtocols: ["http/1.1"] })
			: connectTcp({ host, port });
		this.socket.setNoDelay(true);
		this.socket.once(secure ? "secureConnect" : "connect", () =>
			this.socket.write(
				[
					`GET ${target.pathname || "/"}${target.search} HTTP/1.1`,
					`Host: ${target.host}`,
					"Upgrade: websocket",
					"Connection: Upgrade",
					`Sec-WebSocket-Key: ${key}`,
					"Sec-WebSocket-Version: 13",
					"",
					"",
				].join("\r\n"),
			),
		);
		this.socket.on("data", (chunk: Buffer) => {
			this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
			if (this.readyState === CONNECTING) {
				const end = this.buffer.indexOf("\r\n\r\n");
				if (end < 0) {
					if (this.buffer.length > MAX_HEAD) this.fail();
					return;
				}
				const head = this.buffer.subarray(0, end).toString("latin1");
				this.buffer = this.buffer.subarray(end + 4);
				const answered = /^sec-websocket-accept:[ \t]*(\S+)[ \t]*$/im.exec(head)?.[1];
				if (!/^HTTP\/1\.1 101\b/.test(head) || answered !== accept) return this.fail();
				this.readyState = OPEN;
				this.onopen?.();
			}
			this.readFrames();
		});
		this.socket.on("error", () => this.fail());
		this.socket.on("close", () => this.closed());
	}

	send(data: string) {
		if (this.readyState === OPEN) this.write(0x1, Buffer.from(data, "utf8"));
	}

	close() {
		if (this.readyState === CONNECTING) return this.fail();
		if (this.readyState !== OPEN) return;
		this.readyState = CLOSING;
		const normal = Buffer.alloc(2);
		normal.writeUInt16BE(1000);
		this.write(0x8, normal);
		this.socket.end();
		setTimeout(() => this.socket.destroy(), 1_000).unref();
	}

	/** Every whole frame in the buffer, in order. */
	private readFrames() {
		while (this.readyState === OPEN || this.readyState === CLOSING) {
			const b = this.buffer;
			if (b.length < 2) return;
			const final = (b[0]! & 0x80) !== 0;
			const opcode = b[0]! & 0x0f;
			const masked = (b[1]! & 0x80) !== 0;
			let length = b[1]! & 0x7f;
			let at = 2;
			if (length === 126) {
				if (b.length < 4) return;
				length = b.readUInt16BE(2);
				at = 4;
			} else if (length === 127) {
				if (b.length < 10) return;
				length = Number(b.readBigUInt64BE(2));
				at = 10;
			}
			const maskAt = at;
			if (masked) at += 4;
			if (b.length < at + length) return;
			// A copy, so the buffer it came in can go.
			const payload = Buffer.from(b.subarray(at, at + length));
			if (masked) for (let i = 0; i < payload.length; i++) payload[i] = payload[i]! ^ b[maskAt + (i % 4)]!;
			this.buffer = b.subarray(at + length);
			this.frame(final, opcode, payload);
		}
	}

	private frame(final: boolean, opcode: number, payload: Buffer) {
		if (opcode === 0x8) {
			// The server closes: answered with its own code, then the connection ends.
			if (this.readyState === OPEN) this.write(0x8, payload.subarray(0, 2));
			this.readyState = CLOSING;
			this.socket.end();
			return;
		}
		if (opcode === 0x9) return this.write(0xa, payload);
		if (opcode === 0xa) return;
		if (opcode === 0x1 || opcode === 0x2) this.pieces = [payload];
		else if (opcode === 0x0) this.pieces.push(payload);
		else return this.fail();
		if (!final) return;
		const data = Buffer.concat(this.pieces).toString("utf8");
		this.pieces = [];
		this.onmessage?.({ data });
	}

	/** One frame from the client: always final, always masked (RFC 6455 §5.3). */
	private write(opcode: number, payload: Buffer) {
		if (!this.socket.writable) return;
		const n = payload.length;
		const head = Buffer.alloc(n < 126 ? 2 : n < 65_536 ? 4 : 10);
		head[0] = 0x80 | opcode;
		if (n < 126) head[1] = 0x80 | n;
		else if (n < 65_536) {
			head[1] = 0x80 | 126;
			head.writeUInt16BE(n, 2);
		} else {
			head[1] = 0x80 | 127;
			head.writeBigUInt64BE(BigInt(n), 2);
		}
		const mask = randomBytes(4);
		const body = Buffer.alloc(n);
		for (let i = 0; i < n; i++) body[i] = payload[i]! ^ mask[i % 4]!;
		this.socket.write(Buffer.concat([head, mask, body]));
	}

	/** The connection failed: an error, then closed (as the standard one does). */
	private fail() {
		if (this.readyState === CLOSED) return;
		this.onerror?.({ type: "error" });
		this.socket.destroy();
		this.closed();
	}

	private closed() {
		if (this.readyState === CLOSED) return;
		this.readyState = CLOSED;
		this.onclose?.();
	}
}
