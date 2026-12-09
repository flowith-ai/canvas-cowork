#!/usr/bin/env node
// Built from scripts/ by `node scripts/build.ts`: change the sources and run it, never this file.
var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res, err) => function __init() {
  if (err) throw err[0];
  try {
    return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
  } catch (e) {
    throw err = [e], e;
  }
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// scripts/lib/http.ts
async function parseBody(resp) {
  const text = await resp.text().catch(() => "");
  if (!text) return void 0;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
function describe(body) {
  if (body == null) return "";
  if (typeof body === "string") return body.slice(0, 500);
  const b = body;
  const parts = [b.error, b.reason, b.message, b.detail, b.msg].filter((v) => typeof v === "string");
  return (parts.join(" — ") || JSON.stringify(body)).slice(0, 500);
}
async function httpFailure(resp, what) {
  const body = await parseBody(resp);
  const detail = describe(body);
  const st = resp.status;
  if (st === 401)
    return new CliError(`${what}: not logged in or session expired — run \`login\`.`, "NOT_LOGGED_IN", body, st);
  if (st === 402)
    return new CliError(
      `${what}: not enough credits or the plan doesn't include this model (${detail || "payment required"}). Top up: https://flowith.io/pricing`,
      "NO_CREDITS",
      body,
      st
    );
  if (st === 403) return new CliError(`${what}: forbidden${detail ? ` (${detail})` : ""}`, "FORBIDDEN", body, st);
  if (st === 404) return new CliError(`${what}: not found${detail ? ` (${detail})` : ""}`, "NOT_FOUND", body, st);
  if (st === 429) return new CliError(`${what}: rate limited${detail ? ` (${detail})` : ""}`, "RATE_LIMITED", body, st);
  if (st === 413) return new CliError(`${what}: too large${detail ? ` (${detail})` : ""}`, "TOO_LARGE", body, st);
  const b = body && typeof body === "object" ? body : {};
  const typed = [b.error_code, b.error_type].find((v) => typeof v === "string" && v);
  return new CliError(
    `${what}: HTTP ${st}${detail ? ` — ${detail}` : ""}`,
    typed ? typed.toUpperCase().replace(/[^A-Z0-9]+/g, "_") : st >= 500 ? "SERVER_ERROR" : "BAD_REQUEST",
    body,
    st
  );
}
function forbidWrites() {
  dryRun = true;
}
function guardWrite(method, what) {
  if (dryRun && method !== "GET")
    throw new CliError(`Dry run: ${method} ${what} would change the canvas and was not sent.`, "DRY_RUN");
}
function noteServerTime(resp) {
  const date = Date.parse(resp.headers.get("date") ?? "");
  if (Number.isFinite(date)) serverOffsetMs = date + 500 - Date.now();
}
async function workerResponse(api, path, init = {}) {
  const method = init.method ?? (init.json !== void 0 || init.body ? "POST" : "GET");
  if (!init.read) guardWrite(method, path.split("?")[0]);
  await api.recheck?.();
  const send2 = () => fetch(`${api.workerURL.replace(/\/$/, "")}${path}`, {
    method,
    headers: {
      Authorization: api.accessToken,
      ...init.json !== void 0 ? { "Content-Type": "application/json" } : {},
      ...init.body instanceof Uint8Array ? { "Content-Type": "application/octet-stream" } : {}
    },
    body: init.json !== void 0 ? JSON.stringify(init.json) : init.body,
    signal: AbortSignal.timeout(init.timeoutMs ?? 6e4)
  });
  let resp = await send2();
  if (resp.status === 401 && api.renew && !(init.body instanceof FormData)) {
    await api.renew();
    resp = await send2();
  }
  noteServerTime(resp);
  if (!resp.ok) throw await httpFailure(resp, `${method} ${path.split("?")[0]}`);
  return resp;
}
async function worker(api, path, init = {}) {
  return await parseBody(await workerResponse(api, path, init));
}
async function rest(api, query, init = {}) {
  const method = init.method ?? (init.json !== void 0 ? "POST" : "GET");
  guardWrite(method, query.split("?")[0]);
  await api.recheck?.();
  const send2 = () => fetch(`${api.supabaseUrl.replace(/\/$/, "")}/rest/v1/${query}`, {
    method,
    headers: {
      apikey: api.supabaseKey,
      Authorization: `Bearer ${api.accessToken}`,
      ...method !== "GET" ? { "x-canvas-agent": api.agent } : {},
      ...init.json !== void 0 ? { "Content-Type": "application/json" } : {},
      ...init.prefer ? { Prefer: init.prefer } : {}
    },
    body: init.json !== void 0 ? JSON.stringify(init.json) : void 0,
    signal: AbortSignal.timeout(init.timeoutMs ?? 3e4)
  });
  let resp = await send2();
  if (resp.status === 401 && api.renew) {
    await api.renew();
    resp = await send2();
  }
  noteServerTime(resp);
  if (!resp.ok) throw await httpFailure(resp, `${method} ${query.split("?")[0]}`);
  return await parseBody(resp);
}
function ilikePattern(q) {
  return `*${q.replace(/[%_\\]/g, (c) => `\\${c}`).replace(/[,.()]/g, " ")}*`;
}
var CliError, dryRun, serverOffsetMs, serverNow, sleep;
var init_http = __esm({
  "scripts/lib/http.ts"() {
    "use strict";
    CliError = class extends Error {
      code;
      data;
      status;
      constructor(message, code = "ERROR", data, status) {
        super(message);
        this.name = "CliError";
        this.code = code;
        this.data = data;
        this.status = status;
      }
    };
    dryRun = false;
    serverOffsetMs = 0;
    serverNow = () => Date.now() + serverOffsetMs;
    sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  }
});

// scripts/lib/websocket.ts
import { createHash as createHash2, randomBytes as randomBytes2 } from "node:crypto";
import { connect as connectTcp, isIP } from "node:net";
import { connect as connectTls } from "node:tls";
var CONNECTING, OPEN, CLOSING, CLOSED, ACCEPT_GUID, MAX_HEAD, NodeWebSocket;
var init_websocket = __esm({
  "scripts/lib/websocket.ts"() {
    "use strict";
    CONNECTING = 0;
    OPEN = 1;
    CLOSING = 2;
    CLOSED = 3;
    ACCEPT_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
    MAX_HEAD = 16384;
    NodeWebSocket = class {
      readyState = CONNECTING;
      onopen = null;
      onerror = null;
      onmessage = null;
      onclose = null;
      socket;
      buffer = Buffer.alloc(0);
      /** The frames of a message that came in pieces, until its last one. */
      pieces = [];
      constructor(url) {
        const target = new URL(url);
        const secure = target.protocol === "wss:" || target.protocol === "https:";
        const host = target.hostname.replace(/^\[|\]$/g, "");
        const port = Number(target.port) || (secure ? 443 : 80);
        const key = randomBytes2(16).toString("base64");
        const accept = createHash2("sha1").update(`${key}${ACCEPT_GUID}`).digest("base64");
        this.socket = secure ? connectTls({ host, port, servername: isIP(host) ? void 0 : host, ALPNProtocols: ["http/1.1"] }) : connectTcp({ host, port });
        this.socket.setNoDelay(true);
        this.socket.once(
          secure ? "secureConnect" : "connect",
          () => this.socket.write(
            [
              `GET ${target.pathname || "/"}${target.search} HTTP/1.1`,
              `Host: ${target.host}`,
              "Upgrade: websocket",
              "Connection: Upgrade",
              `Sec-WebSocket-Key: ${key}`,
              "Sec-WebSocket-Version: 13",
              "",
              ""
            ].join("\r\n")
          )
        );
        this.socket.on("data", (chunk) => {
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
      send(data) {
        if (this.readyState === OPEN) this.write(1, Buffer.from(data, "utf8"));
      }
      close() {
        if (this.readyState === CONNECTING) return this.fail();
        if (this.readyState !== OPEN) return;
        this.readyState = CLOSING;
        const normal = Buffer.alloc(2);
        normal.writeUInt16BE(1e3);
        this.write(8, normal);
        this.socket.end();
        setTimeout(() => this.socket.destroy(), 1e3).unref();
      }
      /** Every whole frame in the buffer, in order. */
      readFrames() {
        while (this.readyState === OPEN || this.readyState === CLOSING) {
          const b = this.buffer;
          if (b.length < 2) return;
          const final = (b[0] & 128) !== 0;
          const opcode = b[0] & 15;
          const masked = (b[1] & 128) !== 0;
          let length = b[1] & 127;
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
          const payload = Buffer.from(b.subarray(at, at + length));
          if (masked) for (let i = 0; i < payload.length; i++) payload[i] = payload[i] ^ b[maskAt + i % 4];
          this.buffer = b.subarray(at + length);
          this.frame(final, opcode, payload);
        }
      }
      frame(final, opcode, payload) {
        if (opcode === 8) {
          if (this.readyState === OPEN) this.write(8, payload.subarray(0, 2));
          this.readyState = CLOSING;
          this.socket.end();
          return;
        }
        if (opcode === 9) return this.write(10, payload);
        if (opcode === 10) return;
        if (opcode === 1 || opcode === 2) this.pieces = [payload];
        else if (opcode === 0) this.pieces.push(payload);
        else return this.fail();
        if (!final) return;
        const data = Buffer.concat(this.pieces).toString("utf8");
        this.pieces = [];
        this.onmessage?.({ data });
      }
      /** One frame from the client: always final, always masked (RFC 6455 §5.3). */
      write(opcode, payload) {
        if (!this.socket.writable) return;
        const n = payload.length;
        const head = Buffer.alloc(n < 126 ? 2 : n < 65536 ? 4 : 10);
        head[0] = 128 | opcode;
        if (n < 126) head[1] = 128 | n;
        else if (n < 65536) {
          head[1] = 128 | 126;
          head.writeUInt16BE(n, 2);
        } else {
          head[1] = 128 | 127;
          head.writeBigUInt64BE(BigInt(n), 2);
        }
        const mask = randomBytes2(4);
        const body = Buffer.alloc(n);
        for (let i = 0; i < n; i++) body[i] = payload[i] ^ mask[i % 4];
        this.socket.write(Buffer.concat([head, mask, body]));
      }
      /** The connection failed: an error, then closed (as the standard one does). */
      fail() {
        if (this.readyState === CLOSED) return;
        this.onerror?.({ type: "error" });
        this.socket.destroy();
        this.closed();
      }
      closed() {
        if (this.readyState === CLOSED) return;
        this.readyState = CLOSED;
        this.onclose?.();
      }
    };
  }
});

// scripts/lib/realtime.ts
var realtime_exports = {};
__export(realtime_exports, {
  Realtime: () => Realtime,
  ackProof: () => ackProof,
  b64url: () => b64url2,
  loginCode: () => loginCode,
  loginKeys: () => loginKeys,
  openSealed: () => openSealed,
  openWith: () => openWith,
  sealWith: () => sealWith,
  verificationCode: () => verificationCode
});
async function loginKeys() {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
  const publicKey = b64url2(await crypto.subtle.exportKey("raw", pair.publicKey));
  return { privateKey: pair.privateKey, publicKey };
}
async function openSealed(privateKey, code, sealed) {
  const sender = await crypto.subtle.importKey(
    "raw",
    fromB64url(sealed.epk),
    { name: "ECDH", namedCurve: "P-256" },
    false,
    []
  );
  const material = await crypto.subtle.importKey(
    "raw",
    await crypto.subtle.deriveBits({ name: "ECDH", public: sender }, privateKey, 256),
    "HKDF",
    false,
    ["deriveKey"]
  );
  const key = await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(0),
      info: new TextEncoder().encode(`flowith-cli-login:${code}`)
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromB64url(sealed.iv), additionalData: new TextEncoder().encode(code) },
    key,
    fromB64url(sealed.ct)
  );
  return { message: JSON.parse(new TextDecoder().decode(plain)), key };
}
async function ackProof(key, code, nonce) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(`${code}:ack`) },
    key,
    new TextEncoder().encode(`ack:${nonce}`)
  );
  return { iv: b64url2(iv), ct: b64url2(ct) };
}
function loginCode(length = 24) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from(crypto.getRandomValues(new Uint8Array(length)), (b) => alphabet[b % alphabet.length]).join("");
}
async function sealWith(key, context2, message) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(context2) },
    await aesKey(key),
    new TextEncoder().encode(JSON.stringify(message))
  );
  return { iv: b64url2(iv), ct: b64url2(ct) };
}
async function openWith(key, context2, sealed) {
  if (!sealed?.iv || !sealed.ct) return null;
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromB64url(sealed.iv), additionalData: new TextEncoder().encode(context2) },
      await aesKey(key),
      fromB64url(sealed.ct)
    );
    return JSON.parse(new TextDecoder().decode(plain));
  } catch {
    return null;
  }
}
var field, Realtime, b64url2, fromB64url, aesKey, verificationCode;
var init_realtime = __esm({
  "scripts/lib/realtime.ts"() {
    "use strict";
    init_websocket();
    field = (v, key) => v && typeof v === "object" ? v[key] : void 0;
    Realtime = class {
      ws;
      ref = 0;
      listeners = /* @__PURE__ */ new Set();
      heartbeat;
      joined = /* @__PURE__ */ new Map();
      url;
      key;
      token;
      constructor(url, key, token) {
        this.url = url;
        this.key = key;
        this.token = token;
      }
      async connect() {
        const ws = `${this.url.replace(/^http/, "ws").replace(/\/$/, "")}/realtime/v1/websocket?apikey=${encodeURIComponent(this.key)}&vsn=1.0.0`;
        await new Promise((resolve6, reject) => {
          this.ws = typeof WebSocket === "function" ? new WebSocket(ws) : new NodeWebSocket(ws);
          const timer = setTimeout(() => reject(new Error("Realtime connection timed out")), 15e3);
          this.ws.onopen = () => {
            clearTimeout(timer);
            this.heartbeat = setInterval(() => this.push("phoenix", "heartbeat", {}), 25e3);
            resolve6();
          };
          this.ws.onerror = () => {
            clearTimeout(timer);
            reject(new Error("Realtime connection failed"));
          };
          this.ws.onmessage = (e) => {
            let m;
            try {
              m = JSON.parse(String(e.data));
            } catch {
              return;
            }
            for (const l of this.listeners) l(m);
          };
          this.ws.onclose = () => {
            if (this.heartbeat) clearInterval(this.heartbeat);
          };
        });
      }
      push(topic, event, payload, ref = String(++this.ref), joinRef = null) {
        if (this.ws.readyState === OPEN) this.ws.send(JSON.stringify({ topic, event, payload, ref, join_ref: joinRef }));
        return ref;
      }
      async join(topic) {
        const full = `realtime:${topic}`;
        const ref = String(++this.ref);
        await new Promise((resolve6, reject) => {
          const timer = setTimeout(() => {
            this.listeners.delete(onReply);
            reject(new Error(`Joining ${topic} timed out`));
          }, 15e3);
          const onReply = (m) => {
            if (m.ref !== ref || m.event !== "phx_reply") return;
            clearTimeout(timer);
            this.listeners.delete(onReply);
            if (field(m.payload, "status") === "ok") resolve6();
            else reject(new Error(`Joining ${topic} was refused`));
          };
          this.listeners.add(onReply);
          this.push(
            full,
            "phx_join",
            {
              config: { broadcast: { self: false }, presence: { key: "" }, postgres_changes: [], private: false },
              ...this.token ? { access_token: this.token } : {}
            },
            ref,
            ref
          );
        });
        this.joined.set(full, ref);
      }
      broadcast(topic, event, payload) {
        const full = `realtime:${topic}`;
        this.push(full, "broadcast", { type: "broadcast", event, payload }, void 0, this.joined.get(full) ?? null);
      }
      /**
       * Calls back on every broadcast `event` on `topic`; returns an unsubscribe function. `T` is what the sender
       * broadcasts on that event: the wire doesn't check it, so the callback reads it as untrusted input.
       */
      on(topic, event, cb) {
        const full = `realtime:${topic}`;
        const l = (m) => {
          if (m.topic === full && m.event === "broadcast" && field(m.payload, "event") === event)
            cb(field(m.payload, "payload"));
        };
        this.listeners.add(l);
        return () => this.listeners.delete(l);
      }
      close() {
        if (this.heartbeat) clearInterval(this.heartbeat);
        try {
          this.ws.close();
        } catch {
        }
      }
    };
    b64url2 = (bytes) => Buffer.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).toString("base64url");
    fromB64url = (text) => new Uint8Array(Buffer.from(text, "base64url"));
    aesKey = (key) => crypto.subtle.importKey("raw", fromB64url(key), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
    verificationCode = (code) => {
      const head = code.replace(/[^A-Za-z0-9]/g, "").slice(0, 6).toUpperCase();
      return `${head.slice(0, 3)}-${head.slice(3)}`;
    };
  }
});

// scripts/lib/desk.ts
var desk_exports = {};
__export(desk_exports, {
  canvasUrl: () => canvasUrl,
  cardsFrom: () => cardsFrom,
  createCanvas: () => createCanvas,
  fetchRows: () => fetchRows,
  fetchRowsById: () => fetchRowsById,
  findCard: () => findCard,
  getCanvas: () => getCanvas,
  isUuid: () => isUuid,
  listCanvases: () => listCanvases,
  markHasCards: () => markHasCards,
  obj: () => obj,
  readCanvas: () => readCanvas,
  readableError: () => readableError,
  resolveCanvas: () => resolveCanvas,
  str: () => str
});
function kindOf(type, d) {
  const valueUrl = httpsUrl(d.value);
  if (type === "11") return { kind: "group" };
  if (type === "13") return { kind: "video", url: httpsUrl(d.videoId) ?? valueUrl };
  if (type === "21") return { kind: "audio", url: httpsUrl(d.audioUrl) ?? valueUrl };
  if (type === "15") return { kind: "web", url: valueUrl };
  if (type === "1") return { kind: "prompt" };
  if (type === "4") return { kind: "note" };
  if (type === "7") return { kind: d.kind === "character" ? "character" : "text" };
  if (type === "22" || type === "25") {
    const asked = obj(d.agentRequest)?.kind;
    if (asked === "image" || asked === "video" || asked === "text") return { kind: asked };
    return { kind: d.isImage === true ? "image" : "other" };
  }
  if (type === "2") {
    if (d.mode === "video_generation") return { kind: "video", url: valueUrl };
    if (d.isImage === true || d.mode === "image_generation" || valueUrl && IMAGE_PATH.test(valueUrl))
      return { kind: "image", url: valueUrl };
    return { kind: "text" };
  }
  return { kind: "other" };
}
function textOf(v) {
  if (typeof v === "string") return v;
  if (v == null) return void 0;
  try {
    return JSON.stringify(v);
  } catch {
    return void 0;
  }
}
function readableError(raw) {
  if (raw == null || raw === "") return void 0;
  let v = raw;
  for (let i = 0; i < 3 && typeof v === "string" && /^\s*\{/.test(v); i++) {
    try {
      v = JSON.parse(v);
    } catch {
      break;
    }
  }
  if (v && typeof v === "object") {
    const o = v;
    const nested = o.request_error && typeof o.request_error === "object" ? o.request_error.message : void 0;
    const text = [o.error_message, o.message, nested, o.error, o.reason].find((x) => typeof x === "string" && x.trim());
    const kind = typeof o.error_type === "string" ? o.error_type : typeof o.value === "string" && /^[a-z_]+$/.test(o.value) ? o.value : void 0;
    const msg = typeof text === "string" ? text : kind;
    return msg ? `${kind && msg !== kind ? `${kind}: ` : ""}${msg}`.replace(/\s+/g, " ").slice(0, 300) : void 0;
  }
  return String(v).replace(/\s+/g, " ").trim().slice(0, 300) || void 0;
}
function cardsFrom(rows) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const datas = new Map(rows.map((r) => [r.id, dataOf(r)]));
  const origins = /* @__PURE__ */ new Map();
  const groupOf = (r) => {
    const g = datas.get(r.id)?.group_id;
    return typeof g === "string" && byId.has(g) && g !== r.id ? g : void 0;
  };
  const originOf = (id, depth = 0) => {
    const cached = origins.get(id);
    if (cached) return cached;
    const r = byId.get(id);
    const pos = r.position && typeof r.position.x === "number" ? r.position : { x: 0, y: 0 };
    const g = groupOf(r);
    const parent = g && depth < 8 ? originOf(g, depth + 1) : void 0;
    const width = sizeOf(r.width ?? datas.get(id)?.width, DEFAULT_SIZE.width);
    const point = { x: (parent?.x ?? 0) + pos.x - width / 2, y: (parent?.y ?? 0) + pos.y };
    origins.set(id, point);
    return point;
  };
  return rows.map((r) => {
    const d = datas.get(r.id);
    const { kind, url } = kindOf(r.type, d);
    const origin = originOf(r.id);
    const groupId = groupOf(r);
    const value = textOf(d.value);
    const title = (r.type === "11" ? [d.name, d.customTitle] : [d.customTitle, d.title, d.name]).map(str).find((t) => t?.trim() && t.trim() !== "AI")?.trim();
    const onCanvas2 = (v) => typeof v === "string" && v !== r.id && byId.has(v) ? v : void 0;
    const follows = r.p_id && r.p_id !== groupId ? onCanvas2(r.p_id) : void 0;
    const madeFrom = [d.baseImageNodeId, d.baseVideoNodeId].map(onCanvas2).filter(Boolean);
    const references = [
      ...new Set(
        (Array.isArray(d.promptReferenceNodes) ? d.promptReferenceNodes : []).map((p) => onCanvas2(p?.id)).filter((v) => Boolean(v) && !madeFrom.includes(v))
      )
    ];
    const prompt = typeof d.prompt === "string" ? d.prompt : typeof r.prompt === "string" ? r.prompt : void 0;
    const preview = str(obj(d.mediaPreview)?.url);
    const error = d.status === "failed" || r.type === "22" || r.type === "25" ? readableError(d.error ?? d.errorMessage ?? d.value) : void 0;
    return {
      id: r.id,
      ref: r.id.slice(0, 8),
      kind,
      type: r.type,
      ...title ? { title } : {},
      ...typeof d.model === "string" && d.model ? { model: d.model } : {},
      ...typeof d.status === "string" && d.status ? { status: d.status } : {},
      ...url ? { url } : {},
      ...preview ? { preview } : {},
      ...prompt ? { prompt } : {},
      ...kind === "text" || kind === "note" || kind === "prompt" || kind === "character" ? value ? { text: value } : {} : {},
      ...typeof d.aspect_ratio === "string" ? { ratio: d.aspect_ratio } : {},
      ...groupId ? { groupId } : {},
      rect: {
        x: Math.round(origin.x),
        y: Math.round(origin.y),
        width: sizeOf(r.width ?? d.width, DEFAULT_SIZE.width),
        height: sizeOf(r.height ?? d.height, DEFAULT_SIZE.height)
      },
      createdAt: r.created_at,
      ...follows ? { follows } : {},
      ...madeFrom.length ? { madeFrom } : {},
      ...references.length ? { references } : {},
      placedBy: d.creatorMedia ? "flo" : typeof d.madeBy === "string" ? d.madeBy : "you",
      ...error ? { error } : {},
      row: r,
      data: d
    };
  });
}
async function fetchRows(api, convId) {
  const rows = [];
  const pageSize = 500;
  for (; ; ) {
    const page = await rest(
      api,
      `flow_node?select=${NODE_COLUMNS}&conv_id=eq.${convId}&type=neq.0&is_delete=not.is.true&order=created_at.asc,id.asc&limit=${pageSize}&offset=${rows.length}`
    );
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}
async function readCanvas(api, convId) {
  return cardsFrom(await fetchRows(api, convId));
}
async function fetchRowsById(api, ids) {
  if (!ids.length) return [];
  return rest(api, `flow_node?select=${NODE_COLUMNS}&id=in.(${ids.join(",")})&is_delete=not.is.true`);
}
function findCard(cards, ref, opts = {}) {
  const q = ref.trim().replace(/^#/, "");
  const lower = q.toLowerCase();
  const exact = cards.find((c) => c.id === lower);
  if (exact) return exact;
  let hits = /^[0-9a-f-]{4,}$/i.test(q) ? cards.filter((c) => c.id.startsWith(lower)) : [];
  if (!hits.length) hits = cards.filter((c) => c.title?.toLowerCase() === lower);
  if (!hits.length && !opts.strict)
    hits = cards.filter((c) => c.title?.toLowerCase().includes(lower) && lower.length >= 2);
  if (hits.length === 1) return hits[0];
  if (!hits.length) throw new CliError(`No card "${ref}" on this canvas. Run \`look\` for the refs.`, "NOT_FOUND");
  throw new CliError(
    `"${ref}" matches ${hits.length} cards: ${hits.slice(0, 8).map((c) => `${c.ref} ${c.kind} "${c.title ?? ""}"`).join("; ")}`,
    "AMBIGUOUS"
  );
}
async function listCanvases(api, userId, query, limit = 20) {
  const q = [
    `conversation?select=id,title,updated_at`,
    `user_id=eq.${userId}`,
    `is_delete=not.is.true`,
    ...query ? [`title=ilike.${encodeURIComponent(ilikePattern(query))}`] : [],
    `order=updated_at.desc`,
    `limit=${limit}`
  ];
  return rest(api, q.join("&"));
}
async function getCanvas(api, convId) {
  const rows = await rest(
    api,
    `conversation?select=id,title,updated_at,metadata,team_id&id=eq.${convId}&is_delete=not.is.true&limit=1`
  );
  if (!rows[0]) throw new CliError(`Canvas ${convId} not found or not yours to open.`, "NOT_FOUND");
  return rows[0];
}
async function resolveCanvas(api, userId, ref, site) {
  if (/^https?:\/\//i.test(ref)) {
    let url;
    try {
      url = new URL(ref);
    } catch {
      throw new CliError("Invalid canvas URL.", "INVALID_PARAM");
    }
    const id = url.pathname.match(/^\/conv\/([^/]+)\/?$/)?.[1];
    if (!id || !isUuid(id)) throw new CliError("Use a Flowith canvas URL ending in /conv/<id>.", "INVALID_PARAM");
    if (url.origin !== new URL(site).origin)
      throw new CliError(
        `That link is on ${url.origin}, but you connected to ${site}. Use the matching Flowith connection.`,
        "CANVAS_SITE_MISMATCH"
      );
    return getCanvas(api, id.toLowerCase());
  }
  if (isUuid(ref)) return getCanvas(api, ref.toLowerCase());
  const recent = await listCanvases(api, userId, void 0, 200);
  const byPrefix = /^[0-9a-f-]{4,}$/i.test(ref) ? recent.filter((c) => c.id.startsWith(ref.toLowerCase())) : [];
  if (byPrefix.length === 1) return byPrefix[0];
  const byTitle = await listCanvases(api, userId, ref, 10);
  const exact = byTitle.filter((c) => c.title?.toLowerCase() === ref.toLowerCase());
  const pick2 = exact.length === 1 ? exact[0] : byTitle.length === 1 ? byTitle[0] : void 0;
  if (pick2) return pick2;
  if (!byTitle.length && !byPrefix.length)
    throw new CliError(`No canvas matches "${ref}". Try \`canvases\`.`, "NOT_FOUND");
  const options = [...byPrefix, ...byTitle].slice(0, 8).map((c) => `${c.id.slice(0, 8)} "${c.title ?? ""}"`);
  throw new CliError(`"${ref}" matches several canvases: ${options.join("; ")}`, "AMBIGUOUS");
}
async function createCanvas(api, userId, title) {
  const id = crypto.randomUUID();
  const rows = await rest(api, "conversation?select=id,title,updated_at", {
    json: { id, title, user_id: userId, type: "canvas", is_absolute_mode: true },
    prefer: "return=representation"
  });
  return rows[0] ?? { id, title, updated_at: (/* @__PURE__ */ new Date()).toISOString() };
}
async function markHasCards(api, convId) {
  const rows = await rest(
    api,
    `conversation?select=metadata&id=eq.${convId}&limit=1`
  );
  const metadata = rows[0]?.metadata;
  if (metadata?.flow_node_data !== false) return;
  await rest(api, `conversation?id=eq.${convId}`, {
    method: "PATCH",
    json: { metadata: { ...metadata, flow_node_data: true } },
    prefer: "return=minimal"
  });
}
function canvasUrl(site, convId) {
  return `${site.replace(/\/$/, "")}/conv/${convId}`;
}
var NODE_COLUMNS, UUID, isUuid, dataOf, str, obj, httpsUrl, IMAGE_PATH, DEFAULT_SIZE, sizeOf;
var init_desk = __esm({
  "scripts/lib/desk.ts"() {
    "use strict";
    init_http();
    NODE_COLUMNS = "id,conv_id,type,p_id,position,width,height,data,created_at,prompt";
    UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    isUuid = (s) => UUID.test(s);
    dataOf = (row) => {
      if (!row.data) return {};
      if (typeof row.data === "string") {
        try {
          const parsed = JSON.parse(row.data);
          return parsed && typeof parsed === "object" ? parsed : {};
        } catch {
          return {};
        }
      }
      return row.data;
    };
    str = (v) => typeof v === "string" ? v : void 0;
    obj = (v) => v && typeof v === "object" && !Array.isArray(v) ? v : void 0;
    httpsUrl = (v) => typeof v === "string" && /^https?:\/\/\S+$/i.test(v.trim()) ? v.trim() : void 0;
    IMAGE_PATH = /\.(png|jpe?g|webp|gif|avif|heic)(\?|$)/i;
    DEFAULT_SIZE = { width: 320, height: 320 };
    sizeOf = (v, fallback) => {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? n : fallback;
    };
  }
});

// scripts/lib/placement.ts
var CANVAS_NODE_GAP, CANVAS_GROUP_GAP, CANVAS_GROUP_PADDING, CANVAS_DEFAULT_NODE_WIDTH, CANVAS_GROUP_COLUMNS, DEFAULT_VIEW_ASPECT, LATTICE_RADIUS, conflicts, clear, centreOf, insideView, latticeAround, besideAnchor, rightThenDown, inEmptySpace, placeSingle, groupColumns, groupLayout, isClear;
var init_placement = __esm({
  "scripts/lib/placement.ts"() {
    "use strict";
    CANVAS_NODE_GAP = 32;
    CANVAS_GROUP_GAP = 48;
    CANVAS_GROUP_PADDING = 40;
    CANVAS_DEFAULT_NODE_WIDTH = 384;
    CANVAS_GROUP_COLUMNS = 4;
    DEFAULT_VIEW_ASPECT = 16 / 10;
    LATTICE_RADIUS = 40;
    conflicts = (rect, other) => rect.x - CANVAS_NODE_GAP < other.x + other.width && rect.x + rect.width + CANVAS_NODE_GAP > other.x && rect.y - CANVAS_NODE_GAP < other.y + other.height && rect.y + rect.height + CANVAS_NODE_GAP > other.y;
    clear = (rect, obstacles) => obstacles.every((obstacle) => !conflicts(rect, obstacle));
    centreOf = (rect) => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
    insideView = (rect, view) => rect.x >= view.x && rect.y >= view.y && rect.x + rect.width <= view.x + view.width && rect.y + rect.height <= view.y + view.height;
    latticeAround = (reference, size) => {
      const step = Math.max(CANVAS_NODE_GAP, Math.round(Math.min(size.width, size.height) / 2));
      const candidates = [];
      for (let i = -LATTICE_RADIUS; i <= LATTICE_RADIUS; i += 1) {
        for (let j = -LATTICE_RADIUS; j <= LATTICE_RADIUS; j += 1) {
          candidates.push({
            x: Math.round(reference.x + i * step - size.width / 2),
            y: Math.round(reference.y + j * step - size.height / 2),
            width: size.width,
            height: size.height
          });
        }
      }
      const distance = (rect) => {
        const centre = centreOf(rect);
        return Math.hypot(centre.x - reference.x, centre.y - reference.y);
      };
      return candidates.map((rect) => ({ rect, distance: distance(rect) })).sort((a, b) => a.distance - b.distance || a.rect.y - b.rect.y || a.rect.x - b.rect.x).map(({ rect }) => rect);
    };
    besideAnchor = (anchor, size, obstacles) => {
      const gap = CANVAS_NODE_GAP;
      const aligned = [
        { x: anchor.x + anchor.width + gap, y: anchor.y, ...size },
        { x: anchor.x, y: anchor.y + anchor.height + gap, ...size },
        { x: anchor.x - size.width - gap, y: anchor.y, ...size },
        { x: anchor.x, y: anchor.y - size.height - gap, ...size }
      ];
      const found = [...aligned, ...latticeAround(centreOf(anchor), size)].find((rect) => clear(rect, obstacles));
      if (!found) throw new Error("No free space near the source node.");
      return found;
    };
    rightThenDown = (size, view, obstacles) => {
      const gap = CANVAS_NODE_GAP;
      const left = Math.round(Math.max(view.x, view.x + view.width / 2 - size.width / 2));
      const top = Math.round(Math.max(view.y, view.y + view.height / 2 - size.height / 2));
      const right = view.x + view.width - size.width;
      const inColumns = obstacles.filter((rect) => rect.x < view.x + view.width + gap && rect.x + rect.width + gap > left);
      const xs = [.../* @__PURE__ */ new Set([left, ...inColumns.map((rect) => rect.x + rect.width + gap)])].filter((x) => x >= left && x <= Math.max(left, right)).sort((a, b) => a - b);
      const lowest = inColumns.reduce((bottom, rect) => Math.max(bottom, rect.y + rect.height), view.y + view.height);
      const ys = [.../* @__PURE__ */ new Set([top, ...inColumns.map((rect) => rect.y + rect.height + gap), lowest + gap])].filter((y) => y >= top).sort((a, b) => a - b);
      for (const y of ys) {
        for (const x of xs) {
          const rect = { x, y, width: size.width, height: size.height };
          if (clear(rect, inColumns)) return rect;
        }
      }
      return void 0;
    };
    inEmptySpace = (size, context2) => {
      const { obstacles, view } = context2;
      if (view) {
        const placed = rightThenDown(size, view, obstacles);
        if (placed) return placed;
      }
      const reference = view ? centreOf(view) : obstacles.length === 0 ? { x: 0, y: 0 } : {
        x: Math.max(...obstacles.map((rect) => rect.x + rect.width)) + CANVAS_NODE_GAP + size.width / 2,
        y: Math.min(...obstacles.map((rect) => rect.y)) + size.height / 2
      };
      const candidates = latticeAround(reference, size).filter((rect) => clear(rect, obstacles));
      if (view) {
        const inside = candidates.find((rect) => insideView(rect, view));
        if (inside) return inside;
      }
      if (candidates.length === 0) throw new Error("No free space on the canvas.");
      return candidates[0];
    };
    placeSingle = (size, context2) => context2.anchor ? besideAnchor(context2.anchor, size, context2.obstacles) : inEmptySpace(size, context2);
    groupColumns = (count, cell, viewAspect) => {
      let best = 1;
      let bestScore = Infinity;
      for (let columns = 1; columns <= Math.min(count, CANVAS_GROUP_COLUMNS); columns += 1) {
        const rows = Math.ceil(count / columns);
        const last = count - (rows - 1) * columns;
        if (rows > 1 && last < Math.ceil(columns / 2)) continue;
        const width = columns * cell.width + (columns - 1) * CANVAS_GROUP_GAP;
        const height = rows * cell.height + (rows - 1) * CANVAS_GROUP_GAP;
        const score = Math.abs(Math.log(width / height / viewAspect));
        if (score < bestScore - 1e-9) {
          best = columns;
          bestScore = score;
        }
      }
      return best;
    };
    groupLayout = (sizes, view) => {
      if (sizes.length === 0) throw new Error("A group needs at least one member.");
      const cell = {
        width: sizes.reduce((sum, size) => sum + size.width, 0) / sizes.length,
        height: sizes.reduce((sum, size) => sum + size.height, 0) / sizes.length
      };
      const viewAspect = view && view.width > 0 && view.height > 0 ? view.width / view.height : DEFAULT_VIEW_ASPECT;
      const columns = groupColumns(sizes.length, cell, viewAspect);
      const columnWidths = Array.from(
        { length: columns },
        (_, column) => Math.max(...sizes.filter((_2, index) => index % columns === column).map((size) => size.width))
      );
      const rowCount = Math.ceil(sizes.length / columns);
      const rowHeights = Array.from(
        { length: rowCount },
        (_, row) => Math.max(...sizes.slice(row * columns, row * columns + columns).map((size) => size.height))
      );
      const offset = (lengths, index) => lengths.slice(0, index).reduce((sum, length) => sum + length + CANVAS_GROUP_GAP, 0);
      const members = sizes.map((size, index) => ({
        x: CANVAS_GROUP_PADDING + offset(columnWidths, index % columns),
        y: CANVAS_GROUP_PADDING + offset(rowHeights, Math.floor(index / columns)),
        width: size.width,
        height: size.height
      }));
      return {
        width: offset(columnWidths, columns) - CANVAS_GROUP_GAP + CANVAS_GROUP_PADDING * 2,
        height: offset(rowHeights, rowCount) - CANVAS_GROUP_GAP + CANVAS_GROUP_PADDING * 2,
        members
      };
    };
    isClear = (rect, obstacles) => clear(rect, obstacles);
  }
});

// scripts/lib/write.ts
var write_exports = {};
__export(write_exports, {
  NODE_TYPE: () => NODE_TYPE,
  anchorRect: () => anchorRect,
  cardSize: () => cardSize,
  nearestFree: () => nearestFree,
  obstaclesOf: () => obstaclesOf,
  patch: () => patch,
  placeCards: () => placeCards,
  tryPatch: () => tryPatch
});
function cardSize(kind, ratio) {
  if (kind === "text" || kind === "note") return { width: CANVAS_DEFAULT_NODE_WIDTH, height: 520 };
  if (kind === "audio") return { width: CANVAS_DEFAULT_NODE_WIDTH, height: 120 };
  const m = /^(\d+(?:\.\d+)?)[:x](\d+(?:\.\d+)?)$/.exec(ratio ?? "");
  const value = m && Number(m[2]) > 0 ? Number(m[1]) / Number(m[2]) : kind === "video" ? 16 / 9 : 1;
  return { width: CANVAS_DEFAULT_NODE_WIDTH, height: Math.round(CANVAS_DEFAULT_NODE_WIDTH / value) };
}
function nearestFree(size, at, obstacles, step = 48) {
  const candidates = [];
  for (let i = -40; i <= 40; i++)
    for (let j = -40; j <= 40; j++) candidates.push({ x: at.x + i * step, y: at.y + j * step, d: Math.hypot(i, j) });
  candidates.sort((p, q) => p.d - q.d);
  const hit = candidates.find((c) => isClear({ x: c.x, y: c.y, ...size }, obstacles));
  if (!hit) throw new CliError("No free space near there.", "NO_SPACE");
  return { x: hit.x, y: hit.y };
}
async function insert(api, rows) {
  return rest(api, "flow_node?select=id,conv_id,type,p_id,position,width,height,data,created_at", {
    json: rows,
    prefer: "return=representation"
  });
}
function wholeData(raw) {
  const cond = raw === null || raw === void 0 ? "is.null" : `eq.${JSON.stringify(raw)}`;
  return encodeURIComponent(cond).length <= WHOLE_LIMIT ? cond : void 0;
}
async function tryPatch(api, card, fields, opts = {}) {
  const q = new URLSearchParams({
    id: `eq.${card.id}`,
    created_at: `eq.${card.createdAt}`,
    is_delete: "not.is.true",
    select: "id"
  });
  const read = opts.asRead ?? ("data" in fields ? card.data : void 0);
  const stringRow = typeof card.row?.data === "string";
  for (const key of read ? ["status", "agentAttempt"] : []) {
    const v = stringRow ? null : markOf(read, key);
    q.append(`data->>${key}`, v === null ? "is.null" : `eq.${v}`);
  }
  if (opts.type && card.type) q.set("type", `eq.${card.type}`);
  const whole = opts.whole && card.row ? wholeData(card.row.data) : void 0;
  if (whole) q.set("data", whole);
  if (opts.whole && card.row?.conv_id) q.set("conv_id", `eq.${card.row.conv_id}`);
  const rows = await rest(api, `flow_node?${q}`, {
    method: "PATCH",
    json: fields,
    prefer: "return=representation"
  });
  if (rows?.length) return "done";
  let now;
  try {
    now = cardsFrom(await fetchRowsById(api, [card.id]))[0];
  } catch {
    return "unchecked";
  }
  if (!now) return "gone";
  if (whole && JSON.stringify(sorted(now.row.data)) !== JSON.stringify(sorted(card.row.data))) return "changed";
  if (read && stringRow && typeof now.row.data !== "string") return "changed";
  if (read && (markOf(now.data, "status") !== markOf(read, "status") || markOf(now.data, "agentAttempt") !== markOf(read, "agentAttempt")))
    return "changed";
  if (opts.type && card.type && now.type !== card.type) return "changed";
  return "forbidden";
}
async function patch(api, card, fields, opts = {}) {
  const outcome = await tryPatch(api, card, fields, opts);
  const ref = card.id.slice(0, 8);
  if (outcome === "gone") throw new CliError(`Card ${ref} is no longer on the canvas.`, "NOT_FOUND");
  if (outcome === "changed")
    throw new CliError(
      `Card ${ref} changed while this ran (its result came in, or another command changed it): \`look\` and try again.`,
      "BUSY"
    );
  if (outcome === "forbidden") throw new CliError(`Card ${ref} couldn't be changed (not yours to edit).`, "FORBIDDEN");
  if (outcome === "unchecked")
    throw new CliError(
      `Card ${ref} wasn't changed, and reading it back to tell why failed: try again.`,
      "SERVER_ERROR"
    );
}
async function placeCards(api, convId, cards, items, where = {}) {
  if (!items.length) throw new CliError("Nothing to place.", "INVALID_PARAM");
  const ids = items.map(() => crypto.randomUUID());
  for (const item of items) item.data = { madeBy: api.agent, ...item.data };
  const base3 = (item, i) => ({
    id: ids[i],
    conv_id: convId,
    type: NODE_TYPE[item.kind],
    c_ids: [],
    width: item.size.width,
    height: item.size.height
  });
  if (where.into) return addToGroup(api, cards, where.into, items, ids, base3);
  if (items.length === 1 && !where.group) {
    const rect = placeSingle(items[0].size, {
      obstacles: obstaclesOf(cards),
      anchor: anchorRect(cards, where.anchor)
    });
    const rows2 = await insert(api, [
      { ...base3(items[0], 0), p_id: convId, position: centreTop(rect), data: { ...stamps(), ...items[0].data } }
    ]);
    await markHasCards(api, convId).catch(() => {
    });
    await settle(api, convId, rows2[0], rect);
    return { ids, rows: rows2 };
  }
  const layout2 = groupLayout(items.map((i) => i.size));
  const frame = placeSingle(
    { width: layout2.width, height: layout2.height },
    { obstacles: obstaclesOf(cards), anchor: anchorRect(cards, where.anchor) }
  );
  const groupId = crypto.randomUUID();
  const group = {
    id: groupId,
    conv_id: convId,
    type: "11",
    p_id: convId,
    c_ids: [],
    position: centreTop(frame),
    width: layout2.width,
    height: layout2.height,
    data: {
      ...stamps(),
      madeBy: api.agent,
      value: "",
      name: where.group || "Group",
      width: layout2.width,
      height: layout2.height,
      title: `分组 (${items.length} 个节点)`,
      channelGroupInnerNodes: ids,
      layoutMode: "free"
    }
  };
  const members = items.map((item, i) => {
    const m = layout2.members[i];
    return {
      ...base3(item, i),
      p_id: groupId,
      position: { x: Math.round(m.x + m.width / 2), y: Math.round(m.y) },
      data: { ...stamps(), ...item.data, group_id: groupId }
    };
  });
  const rows = await insert(api, [group, ...members]);
  await markHasCards(api, convId).catch(() => {
  });
  const groupRow = rows.find((r) => r.id === groupId);
  if (groupRow) await settle(api, convId, groupRow, frame);
  return { ids, groupId, rows };
}
async function settle(api, convId, row, rect) {
  try {
    const { readCanvas: readCanvas2 } = await Promise.resolve().then(() => (init_desk(), desk_exports));
    const now = await readCanvas2(api, convId);
    const others = obstaclesOf(now, [row.id]);
    if (isClear(rect, others)) return;
    const free = nearestFree({ width: rect.width, height: rect.height }, rect, others);
    const position = centreTop({ ...free, width: rect.width, height: rect.height });
    await patch(api, { id: row.id, createdAt: row.created_at }, { position });
    rect.x = free.x;
    rect.y = free.y;
    row.position = position;
  } catch {
  }
}
async function addToGroup(api, cards, group, items, ids, base3) {
  if (group.kind !== "group") throw new CliError(`${group.ref} is not a group.`, "INVALID_PARAM");
  const members = cards.filter((c) => c.groupId === group.id).sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
  const sizes = [...members.map((m) => ({ width: m.rect.width, height: m.rect.height })), ...items.map((i) => i.size)];
  const layout2 = groupLayout(sizes);
  let frame = { x: group.rect.x, y: group.rect.y, width: layout2.width, height: layout2.height };
  const keep = [group.id, ...members.map((m) => m.id)];
  const others = obstaclesOf(cards, keep);
  if (!isClear(frame, others))
    frame = placeSingle({ width: layout2.width, height: layout2.height }, { obstacles: others, anchor: group.rect });
  const memberIds = [...members.map((m) => m.id), ...ids];
  const at = (i) => {
    const m = layout2.members[i];
    return { x: Math.round(m.x + m.width / 2), y: Math.round(m.y) };
  };
  const rows = await insert(
    api,
    items.map((item, i) => ({
      ...base3(item, i),
      p_id: group.id,
      position: at(members.length + i),
      data: { ...stamps(), ...item.data, group_id: group.id }
    }))
  );
  await patch(api, group, {
    position: centreTop(frame),
    width: layout2.width,
    height: layout2.height,
    data: {
      ...group.data,
      width: layout2.width,
      height: layout2.height,
      channelGroupInnerNodes: memberIds,
      title: `分组 (${memberIds.length} 个节点)`
    }
  });
  await Promise.all(members.map((m, i) => patch(api, m, { position: at(i) })));
  return { ids, groupId: group.id, rows };
}
var NODE_TYPE, stamps, centreTop, anchorRect, obstaclesOf, markOf, WHOLE_LIMIT, sorted;
var init_write = __esm({
  "scripts/lib/write.ts"() {
    "use strict";
    init_desk();
    init_http();
    init_placement();
    NODE_TYPE = { image: "2", video: "13", audio: "21", text: "2", note: "2" };
    stamps = () => ({ createdAt: (/* @__PURE__ */ new Date()).toISOString(), timestamp: Math.floor(Date.now() / 1e3).toString() });
    centreTop = (r) => ({ x: Math.round(r.x + r.width / 2), y: Math.round(r.y) });
    anchorRect = (cards, card) => card ? (card.groupId ? cards.find((c) => c.id === card.groupId)?.rect : void 0) ?? card.rect : void 0;
    obstaclesOf = (cards, except = []) => cards.filter((c) => !c.groupId && !except.includes(c.id)).map((c) => c.rect);
    markOf = (data, key) => {
      const v = data?.[key];
      return v === void 0 || v === null ? null : String(v);
    };
    WHOLE_LIMIT = 12e3;
    sorted = (v) => Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(
      Object.keys(v).sort().map((k) => [k, sorted(v[k])])
    ) : v;
  }
});

// scripts/lib/runtime.ts
import { webcrypto } from "node:crypto";
var OLDEST_NODE = 18;
var [major = 0] = process.versions.node.split(".").map(Number);
if (!process.versions.bun && major < OLDEST_NODE) {
  process.stderr.write(`canvas-cowork needs Node ${OLDEST_NODE} or later (this is ${process.version}), or Bun.
`);
  process.exit(1);
}
if (!globalThis.crypto)
  Object.defineProperty(globalThis, "crypto", {
    value: webcrypto,
    configurable: true,
    enumerable: true,
    writable: true
  });
var emitWarning = process.emitWarning;
process.emitWarning = ((warning, ...rest2) => /^(The Fetch API is an experimental feature|WebSockets are experimental)/.test(
  String(warning?.message ?? warning)
) ? void 0 : emitWarning.call(process, warning, ...rest2));
function needsNewerNode(error) {
  const { code, message } = error ?? {};
  if (code === "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM" && String(message).includes("watch recursively"))
    return `Watching a folder (\`sync --watch\`) on Linux needs Node 20 or later (this is ${process.version}).`;
  return void 0;
}

// scripts/cli/args.ts
init_http();
var BOOLEAN_FLAGS = /* @__PURE__ */ new Set([
  "json",
  "quiet",
  "no-wait",
  "wait",
  "full",
  "fresh",
  "dry-run",
  "no-audio",
  "audio",
  "draft",
  "transparent",
  "web-search",
  "no-open",
  "code",
  "open",
  "handoff",
  "instrumental",
  "vocals",
  "layout",
  "layers",
  "add",
  "help",
  "watch"
]);
function parseArgs(argv) {
  const pos = [];
  const flags2 = /* @__PURE__ */ new Map();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      pos.push(...argv.slice(i + 1));
      break;
    }
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const name = eq > 0 ? a.slice(2, eq) : a.slice(2);
      let value;
      if (eq > 0) value = a.slice(eq + 1);
      else if (BOOLEAN_FLAGS.has(name)) value = "true";
      else if (argv[i + 1] !== void 0 && !argv[i + 1].startsWith("--")) value = argv[++i];
      else if (name === "voice")
        value = "true";
      else throw new CliError(`--${name} requires a value. See \`<command> --help\`.`, "INVALID_PARAM");
      flags2.set(name, [...flags2.get(name) ?? [], value]);
    } else pos.push(a);
  }
  return { cmd: pos.shift() ?? "help", pos, flags: flags2 };
}
var flag = (a, name) => a.flags.get(name)?.at(-1);
var flags = (a, name) => (a.flags.get(name) ?? []).flatMap(
  (v) => v.split(",").map((s) => s.trim()).filter(Boolean)
);
var has = (a, name) => a.flags.has(name) && flag(a, name) !== "false";
var num = (a, name) => {
  const v = flag(a, name);
  if (v === void 0) return void 0;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new CliError(`--${name} takes a number.`, "INVALID_PARAM");
  return n;
};

// scripts/lib/version.ts
import { readFileSync } from "node:fs";
var VERSION = (() => {
  try {
    return JSON.parse(readFileSync(new URL("../../package.json", new URL("../scripts/lib/version.ts", import.meta.url).href), "utf8")).version ?? "0";
  } catch {
    return "0";
  }
})();
var packageUrl = (version) => `https://edge.flowith.io/cw/canvas-cowork-${version}.tgz`;

// scripts/cli/help.ts
var HELP = `canvas-cowork — work on a Flowith 3.0 canvas. Every command that makes or changes something is a call of
Flowith's hosted tools (the ones a host's own Flowith connection has), with the same prices and answers.

  node dist/canvas-cowork.mjs <command> [args] [--flags]   (Node 18+ or bun; or npx -y ${packageUrl(VERSION)})

SET UP      login [--agent claude-code] [--site flowith.io] [--no-open] [--code]   Flowith's sign-in page in the browser:
            one click on Allow (none when allowed lately); a link and a code only when the browser is elsewhere
            whoami · credits · spent [--since 30m] · logout
FLOWITH     tools [tool…]                Flowith's hosted tools (an app's own Flowith connection has the same): each by name
            and title; named, each whole with its input
            call <tool> '{"arg": …}'     run one, answered as the tool answers (- reads the JSON from stdin)
CANVASES    canvases [search] · new "title" [--open] · use <canvas|url> · rename canvas "title"
            open [--handoff]              open in the default browser, or return the URL for the agent's browser
SEE         look [words] [--kind image] [--status running|failed] [--by codex]   the canvas map, or the cards that match
            read <card…>                 a card in full: what made it, its text or media (pictures saved to look at)
            shots [card…] [--full]       download previews to look at (Read the files)
            save <card…> [--out dir]     download originals / text; --layers: a layered picture's layers too, with
                                         layers.json (where each sits), to recompose in code and add back
MAKE        image "prompt" ["prompt"…]   [--model a,b] [--ratio 16:9] [--size 2K] [--quality low] [--n 4] [--ref card|file|url]…
                                         where the model offers them (list_models; with no --model, Flowith picks one):
                                         [--transparent] [--format png|jpeg|webp|svg] [--web-search] (looks things up
                                         first) [--video <clip>] [--pdf <file>] (as context)
            edit <card> "change" ["change2"…]  new pictures made from that one, beside it [--model] [--ratio] [--size] [--title]
                                         [--mask mask.png] (white: may change; black: stays; the picture's size), and
                                         --transparent, --format, --web-search, --video, --pdf as above
            vary <card> [--n 3]           a picture, clip or text card's prompt run again, beside it [--model] [--ratio]
            retry [card…]                 failed cards again (all failed cards when none named): a clip in place, a picture
                                         or text card beside the failed one
            video "prompt"               [--model] [--first card|file] [--last …] [--ref …]… [--duration 5] [--resolution 720p]
                                         [--ratio] [--no-audio] [--draft] [--extend clip] [--edit-video clip]
            text "prompt"                [--model a,b,c] [--ref card]… [--system "…"]
            speech "words" [--for clip] [--voice <sound card>]  ·  music "style" [--lyrics "…"] [--duration s] [--for clip]
            (Seed Audio; speech says the words as written, music is instrumental unless it has --lyrics or --vocals)
TOOLS       upscale <card> [--to 4k] [--model <upscaler>] (--to 2k|4k|8k: that model's sizes) · expand <card> --ratio 16:9
            cutout <card> ["thing"…] (named: one cut-out card per thing, up to 4)
ARRANGE     add <file|url…> · note "text" · write <card> "text" · move <card> --to x,y | --right-of c | --below c
            arrange <cards…> --as row|column|grid  ·  arrange <group>  ·  group <cards…> --name "…" · ungroup <group>
            rename <card|group> "title" · link <from> <to> · unlink <from> <to> · copy <card> · delete <card…>
            wait [taskId|card…]           work started with --no-wait, or cards still generating
            (the canvas is a folder, a card a file, a group a folder: note, write, rename, group, ungroup, link, copy and
            delete change it in your name; write a text card after reading it, and a card changed since is refused)
ON CANVAS   (run by the user's open canvas; with none open: needs_canvas, with the URL to open, then run it again)
            selection (the cards selected in the browser) · focus <cards…> (show cards in the browser)
            move, arrange and tidy [cards…] [--as row|column|grid|left|top|hdistribute…] (no cards: Organize)
            split <card> --rows 2 --cols 2 · angles <card> [--angles low,closeUp,wide,side,back,high,overShoulder]
            relight <card> --preset window|golden|blueHour|neon|rim|noir|studio|candle
            layers <card> [--count 3-6] (one card that keeps its layers; save it --layers) · vectorize <card> (an SVG)
            lipsync <clip> --with <sound> · motion <clip> --with <picture> · soundtrack <clip> "music" | --voice "words"
            breakdown <clip> [--layout] · character <picture> --name "Mia" [--subject animal] · cut <cards…>
            stage "scene idea" [--cast cards] · shoot <stage> [--shots all] · do <operation|tool> --input '{…}'
MODELS      models [image|video|text|audio] [--canvas c]   price, and whether your credits pay (list_models)
            models <id>   one model's full limits
FOLDER      sync <dir> [--watch] [--every 2] [--message "…"]   keep a directory in step with the
            canvas's shared folder: changes here go back as a new version, others' come down; a conflict is held
            here with <<<<<<< markers until resolved

Placement   new cards sit beside --near <card>, else beside what they are made from; --group "name" puts the results in
            one group once made, --into <group> in an existing one.
Cards       a card is named by its path in the canvas folder (look and read show them), its ref (the first 8 characters of
            its id), a longer id prefix, or its title.
References  in prompts, name references @image1 @image2 @video1 @audio1 in --ref order; Flowith gives each model its own
            naming (Seedance 图片1, Kling @image_1, image models 图1/image 1).
Paying      work within the user's ask-above limit runs at once; above it the answer is needs_budget with its price: once
            the user agrees, \`call open_budget '{…}'\` and run it again with --budget <id>.
Global      --canvas <ref|url>  --json  --quiet  --no-wait  --timeout <s>  --budget <id>
            --dry-run (making commands, add, note, delete: the calls it would make and their price; nothing is made)
            --agent <claude-code|codex|…> (auto-detected)  ·  env FLOWITH_URL, FLOWITH_CANVAS, FLOWITH_HOME
`;

// scripts/cli/output.ts
var mode = {
  /** --quiet (and --json): no progress on stderr. */
  quiet: false,
  /** --json: one line of JSON per answer. */
  json: false,
  /** --dry-run: nothing is created, uploaded, sent or charged. */
  dryRun: false
};
var log = (m) => {
  if (!mode.quiet) process.stderr.write(`${m}
`);
};
var out = (data) => process.stdout.write(`${JSON.stringify(data, null, mode.json ? 0 : 2)}
`);
function agentName(a) {
  const named2 = flag(a, "agent") ?? flag(a, "bot") ?? process.env.FLOWITH_AGENT;
  if (named2) return named2;
  const e = process.env;
  if (e.DSH_SHELL) return "dsh";
  if (e.CLAUDECODE || e.CLAUDE_CODE_ENTRYPOINT) return "claude-code";
  if (e.CODEX_HOME || e.CODEX_SANDBOX || e.CODEX_MANAGED_BY_NPM || e.CODEX_CI) return "codex";
  if (e.CURSOR_AGENT || e.CURSOR_TRACE_ID) return "cursor";
  if (e.OPENCODE) return "opencode";
  if (e.OPENCLAW) return "openclaw";
  return "other";
}

// scripts/cli/context.ts
import { existsSync as existsSync3 } from "node:fs";
import { resolve as resolve2 } from "node:path";

// scripts/lib/catalog.ts
init_http();
import { existsSync as existsSync2, mkdirSync as mkdirSync2, readFileSync as readFileSync3, writeFileSync as writeFileSync2 } from "node:fs";
import { join as join2 } from "node:path";

// scripts/lib/session.ts
init_http();
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync as readFileSync2, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// scripts/lib/oauth.ts
init_http();
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
var OAUTH_WAIT_MS = 10 * 6e4;
var b64url = (bytes) => bytes.toString("base64url");
var AGENT_NAMES = {
  "claude-code": "Claude Code",
  codex: "Codex",
  cursor: "Cursor",
  antigravity: "Antigravity",
  workbuddy: "WorkBuddy",
  dsh: "DeepSeek Harness",
  opencode: "OpenCode",
  openclaw: "OpenClaw"
};
function agentDisplayName(agent) {
  const known = AGENT_NAMES[agent];
  if (known) return known;
  const named2 = agent.split("").filter((ch) => ch >= " " && ch !== "").join("").trim().slice(0, 60);
  return named2 && named2 !== "other" ? named2 : "Agent";
}
var LoopbackUnavailable = class extends Error {
};
async function listenLoopback(page) {
  let deliver;
  const next = new Promise((resolve6) => deliver = resolve6);
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/callback") {
      res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
      return;
    }
    const callback = Object.fromEntries(url.searchParams);
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
      "Referrer-Policy": "no-referrer",
      // One answer is all this server gives: the browser doesn't keep the connection, so it closes at once.
      Connection: "close"
    }).end(page(callback, String(req.headers["accept-language"] ?? "")));
    deliver(callback);
  });
  await new Promise((resolve6, reject) => {
    server.once("error", (error) => reject(new LoopbackUnavailable(error.message)));
    server.listen(0, "127.0.0.1", () => resolve6());
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new LoopbackUnavailable("no port");
  }
  return { server, port: address.port, next };
}
var escapeHtml = (value) => value.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
function landingPage(agent, callback, acceptLanguage = "") {
  const zh = /^zh|,\s*zh/i.test(acceptLanguage);
  const name = escapeHtml(agentDisplayName(agent));
  const ok = Boolean(callback.code) && !callback.error;
  const title = ok ? zh ? `${name} 已连接` : `${name} is connected` : callback.error === "access_denied" ? zh ? "没有连接" : "Not connected" : zh ? "没能连接" : "Couldn't connect";
  const body = ok ? zh ? `回到 ${name} 即可，它现在可以在你的画布上工作了。这个页面可以关掉了。` : `Go back to ${name}: it can work on your canvas now. You can close this page.` : callback.error === "access_denied" ? zh ? `你没有允许 ${name} 连接 Flowith。这个页面可以关掉了。` : `You didn't allow ${name} to connect to Flowith. You can close this page.` : zh ? `回到 ${name}，让它重新连接 Flowith。` : `Go back to ${name} and ask it to connect Flowith again.`;
  return [
    `<!doctype html><html lang="${zh ? "zh-CN" : "en"}"><head><meta charset="utf-8">`,
    `<meta name="viewport" content="width=device-width,initial-scale=1"><title>Flowith</title><style>`,
    "body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#fff;color:#2d3139;",
    "font:13px/20px 'ABC Oracle','Helvetica Neue',Arial,'PingFang SC',system-ui,sans-serif}",
    "main{width:400px;max-width:calc(100% - 48px);box-sizing:border-box;border:.5px solid #e2e4e8;border-radius:16px;padding:24px}",
    "h1{margin:12px 0 12px;font-size:16px;line-height:24px;font-weight:500;color:#000}p{margin:0;color:#5a6272}svg{fill:#06601e}",
    "@media (prefers-color-scheme:dark){body{background:#0b0c0e;color:#e2e4e8}main{background:#17191d;border-color:#2d3139}",
    "h1{color:#fff}p{color:#a9afbb}svg{fill:#0ff04b}}</style></head><body><main>",
    ok ? `<svg width="28" height="28" viewBox="0 0 256 256" aria-hidden="true"><path d="M173.7 98.3a8 8 0 0 1 0 11.3l-56 56a8 8 0 0 1-11.3 0l-24-24a8 8 0 0 1 11.3-11.3l18.3 18.4 50.3-50.4a8 8 0 0 1 11.4 0ZM232 128A104 104 0 1 1 128 24a104.1 104.1 0 0 1 104 104Zm-16 0a88 88 0 1 0-88 88 88.1 88.1 0 0 0 88-88Z"/></svg>` : "",
    `<h1>${title}</h1><p>${body}</p></main></body></html>`
  ].join("");
}
async function postJson(url, body) {
  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(2e4)
  }).catch((e) => {
    throw new CliError(
      `Couldn't reach Flowith's sign-in server (${e.message}). Check the network and run \`login\` again.`,
      "LOGIN_UNAVAILABLE"
    );
  });
  const json = await resp.json().catch(() => ({}));
  return { status: resp.status, json };
}
async function oauthLogin(params) {
  const { worker: worker2, agent, log: log2 } = params;
  const issuer = new URL(worker2).origin;
  const loopback = await listenLoopback((callback, acceptLanguage) => landingPage(agent, callback, acceptLanguage));
  const { server, port } = loopback;
  try {
    const redirectUri = `http://127.0.0.1:${port}/callback`;
    const registered = await postJson(`${issuer}/oauth/register`, {
      client_name: agentDisplayName(agent),
      redirect_uris: ["http://127.0.0.1/callback"],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      software_id: "canvas-cowork"
    });
    const clientId = registered.json.client_id;
    if (registered.status !== 201 || typeof clientId !== "string") {
      throw new CliError(
        `Flowith's sign-in server refused to register this agent (${String(registered.json.error_description ?? registered.status)}).`,
        "LOGIN_UNAVAILABLE"
      );
    }
    const verifier = b64url(randomBytes(32));
    const challenge = b64url(createHash("sha256").update(verifier).digest());
    const state = b64url(randomBytes(16));
    const authorize = new URL(`${issuer}/oauth/authorize`);
    authorize.search = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      code_challenge: challenge,
      code_challenge_method: "S256",
      state,
      ...params.resource ? { resource: params.resource } : {}
    }).toString();
    const link = authorize.toString();
    const opened = params.open && params.openBrowser(link);
    log2(
      opened ? [
        "Opened Flowith in the browser. Tell the user in one line: if it asks, sign in and click Allow; you carry on by yourself.",
        "(It connects without a click when they copied Flowith's install line in the last 10 minutes, or allowed this agent on this computer lately.)",
        `If nothing opened, the user opens this link on this computer: ${link}`
      ].join("\n") : `Open this link in a browser on this computer, sign in and click Allow:
${link}`
    );
    const waitMs = params.waitMs ?? OAUTH_WAIT_MS;
    let timer;
    const callback = await Promise.race([
      loopback.next,
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(
            new CliError(
              `No answer from the browser within ${Math.round(waitMs / 6e4)} minutes. Run \`login\` again; the user clicks Allow on the Flowith page.`,
              "LOGIN_TIMEOUT"
            )
          ),
          waitMs
        );
      })
    ]).finally(() => clearTimeout(timer));
    if (callback.state !== state)
      throw new CliError("The sign-in answer didn't match this request. Run `login` again.", "LOGIN_DENIED");
    if (callback.iss && callback.iss !== issuer)
      throw new CliError("The sign-in answer came from another server. Run `login` again.", "LOGIN_DENIED");
    if (callback.error === "access_denied")
      throw new CliError("You declined the connection in the browser.", "LOGIN_DENIED");
    if (callback.error || !callback.code)
      throw new CliError(
        `The sign-in didn't complete (${callback.error_description ?? callback.error ?? "no code"}). Run \`login\` again.`,
        "LOGIN_DENIED"
      );
    const token = await fetch(`${issuer}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: callback.code,
        redirect_uri: redirectUri,
        client_id: clientId,
        code_verifier: verifier,
        ...params.resource ? { resource: params.resource } : {}
      }),
      signal: AbortSignal.timeout(3e4)
    }).catch((e) => {
      throw new CliError(
        `Couldn't reach Flowith's sign-in server (${e.message}). Run \`login\` again.`,
        "LOGIN_UNAVAILABLE"
      );
    });
    const tokens = await token.json().catch(() => ({}));
    if (!token.ok || !tokens.access_token)
      throw new CliError(
        `Flowith didn't open the sign-in (${tokens.error_description ?? tokens.error ?? token.status}). Run \`login\` again.`,
        "LOGIN_DENIED"
      );
    return {
      accessToken: tokens.access_token,
      ...tokens.refresh_token ? { refreshToken: tokens.refresh_token } : {},
      clientId
    };
  } finally {
    setTimeout(() => {
      server.close();
      server.closeIdleConnections?.();
    }, 200).unref?.();
  }
}

// scripts/lib/session.ts
var DEFAULT_SITE = "https://flowith.io";
var home = () => process.env.FLOWITH_HOME || join(homedir(), ".flowith");
var sessionFile = () => join(home(), "canvas-session.json");
function siteUrl(site) {
  const url = (site || process.env.FLOWITH_URL || DEFAULT_SITE).trim().replace(/\/+$/, "").replace(/\/blank$/, "");
  return /^https?:\/\//.test(url) ? url : `https://${url}`;
}
function loadSession() {
  const file = sessionFile();
  if (!existsSync(file)) return null;
  try {
    const s = JSON.parse(readFileSync2(file, "utf8"));
    return s.accessToken && s.supabaseUrl ? s : null;
  } catch {
    return null;
  }
}
function saveSession(s) {
  mkdirSync(home(), { recursive: true });
  const tmp = `${sessionFile()}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(s, null, 2), { mode: 384 });
  renameSync(tmp, sessionFile());
  try {
    chmodSync(sessionFile(), 384);
  } catch {
  }
}
function forgetSession() {
  try {
    unlinkSync(sessionFile());
  } catch {
  }
}
var oldLoginFile = () => join(home(), "bot-session.json");
function forgetOldLogin() {
  if (!existsSync(oldLoginFile())) return false;
  try {
    unlinkSync(oldLoginFile());
    return true;
  } catch {
    return false;
  }
}
async function logout() {
  if (!loadSession()) return { ended: false, note: "Not logged in here." };
  let s;
  try {
    s = await activeSession();
  } catch (e) {
    if (e instanceof CliError && e.data?.ended) {
      forgetSession();
      return { ended: true };
    }
    return {
      ended: false,
      note: "Couldn't reach Flowith to end this sign-in; nothing was forgotten. Run `logout` again, or Disconnect the agent in Flowith."
    };
  }
  const sessionId = jwtClaims(s.accessToken).session_id;
  const resp = await fetch(`${s.workerURL}/user/agent-session/end`, {
    method: "POST",
    headers: { Authorization: s.accessToken, "Content-Type": "application/json" },
    body: JSON.stringify({ sessionIds: [sessionId] }),
    signal: AbortSignal.timeout(15e3)
  }).catch(() => null);
  const body = resp?.ok ? await resp.json().catch(() => ({})) : void 0;
  if (!body)
    return {
      ended: false,
      note: "Couldn't reach Flowith to end this sign-in; nothing was forgotten. Run `logout` again, or Disconnect the agent in Flowith."
    };
  forgetSession();
  return body.ended?.includes(String(sessionId)) ? { ended: true } : {
    ended: false,
    note: "Flowith doesn't know this login as an agent sign-in (an older page gave the browser's own); it was only forgotten here. Signing out of Flowith in that browser ends it."
  };
}
var isProduction = (site) => /^https:\/\/(www\.)?flowith\.io$/.test(siteUrl(site));
function workerFor(site) {
  if (process.env.FLOWITH_WORKER_URL) return process.env.FLOWITH_WORKER_URL.replace(/\/+$/, "");
  return isProduction(site) ? "https://edge.flowith.io" : "https://dev-edge.flowith.io";
}
function mcpUrlFor(site) {
  if (process.env.FLOWITH_MCP_URL) return process.env.FLOWITH_MCP_URL;
  if (isProduction(site)) return "https://agent.flowith.io/mcp";
  if (siteUrl(site) === "https://next-gen.flowith.io") return "https://flowith-creator-agent-preview.fly.dev/mcp";
  return void 0;
}
function jwtClaims(jwt) {
  try {
    return JSON.parse(Buffer.from(jwt.split(".")[1] ?? "", "base64url").toString("utf8"));
  } catch {
    return {};
  }
}
var REFRESH_AHEAD_MS = 20 * 6e4;
async function activeSession(opts = {}) {
  const s = loadSession();
  if (!s) throw new CliError("Not logged in. Run `login` once (opens Flowith in your browser).", "NOT_LOGGED_IN");
  if (process.env.FLOWITH_URL && s.site !== siteUrl())
    throw new CliError(
      `Logged in to ${s.site}, but FLOWITH_URL is ${siteUrl()}. Run \`login\` again.`,
      "NOT_LOGGED_IN"
    );
  const exp = (jwtClaims(s.accessToken).exp ?? 0) * 1e3;
  if (!opts.force && exp - Date.now() > REFRESH_AHEAD_MS) return confirmed(s, opts.confirm);
  if (!s.refreshToken) {
    if (exp > Date.now()) return s;
    throw new CliError("Session expired. Run `login` again.", "NOT_LOGGED_IN");
  }
  const resp = await (s.oauthClientId ? fetch(`${new URL(s.workerURL).origin}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: s.refreshToken,
      client_id: s.oauthClientId
    }),
    signal: AbortSignal.timeout(2e4)
  }) : fetch(`${s.supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
    method: "POST",
    headers: { apikey: s.supabaseKey, "Content-Type": "application/json" },
    body: JSON.stringify({ refresh_token: s.refreshToken }),
    signal: AbortSignal.timeout(2e4)
  })).catch(() => null);
  const body = resp ? await resp.json().catch(() => ({})) : {};
  const why = [body.error_code, body.msg, body.error, body.error_description].filter(Boolean).join(": ");
  if (!resp?.ok || !body.access_token) {
    const latest2 = loadSession();
    if (latest2 && latest2.accessToken !== s.accessToken && (jwtClaims(latest2.accessToken).exp ?? 0) * 1e3 > Date.now())
      return latest2;
    if (resp && (resp.status === 400 || resp.status === 401) && (s.oauthClientId ? body.error === "invalid_grant" : /invalid|not valid|revoked|not.found|already.used|expired/i.test(why))) {
      delete s.refreshToken;
      saveSession(s);
      throw new CliError(`The login was ended (${why}). Run \`login\` again.`, "NOT_LOGGED_IN", { ended: true });
    }
    if (exp > Date.now()) return s;
    throw new CliError(
      `Couldn't renew the session (${why || resp?.status || "network error"}). Try again, or run \`login\`.`,
      "NOT_LOGGED_IN"
    );
  }
  const latest = loadSession() ?? s;
  const next = {
    ...latest,
    accessToken: body.access_token,
    ...body.refresh_token ? { refreshToken: body.refresh_token } : {},
    checkedAt: Date.now(),
    savedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  saveSession(next);
  return next;
}
var checkEveryMs = () => Number(process.env.FLOWITH_SIGNIN_CHECK_MS) || 2 * 6e4;
async function confirmed(s, now = false) {
  if (!s.refreshToken || !now && Date.now() - (s.checkedAt ?? 0) < checkEveryMs()) return s;
  const resp = await fetch(`${s.supabaseUrl}/auth/v1/user`, {
    headers: { apikey: s.supabaseKey, Authorization: `Bearer ${s.accessToken}` },
    signal: AbortSignal.timeout(1e4)
  }).catch(() => null);
  if (resp && (resp.status === 401 || resp.status === 403)) {
    if (loadSession()?.accessToken === s.accessToken) forgetSession();
    throw new CliError(
      "This sign-in was ended (Disconnected in Flowith, or `logout`). Run `login` again.",
      "NOT_LOGGED_IN",
      { ended: true }
    );
  }
  if (!resp?.ok) return s;
  const latest = loadSession();
  if (latest && latest.accessToken !== s.accessToken) return latest;
  const next = { ...s, checkedAt: Date.now() };
  saveSession(next);
  return next;
}
function apiOf(s, agent) {
  const api = {
    supabaseUrl: s.supabaseUrl,
    supabaseKey: s.supabaseKey,
    accessToken: s.accessToken,
    workerURL: s.workerURL,
    agent
  };
  const who = jwtClaims(s.accessToken).sub;
  const same = (next) => {
    if (jwtClaims(next.accessToken).sub !== who || next.site !== s.site)
      throw new CliError(
        "The login here changed while this command ran (another terminal logged in to another account or site). Run the command again.",
        "NOT_LOGGED_IN"
      );
    return next;
  };
  api.renew = async () => {
    api.accessToken = same(await activeSession({ force: true })).accessToken;
  };
  let asked = Date.now();
  api.recheck = async () => {
    if (Date.now() - asked < checkEveryMs()) return;
    asked = Date.now();
    api.accessToken = same(await activeSession({ confirm: true })).accessToken;
  };
  return api;
}
function userIdOf(s) {
  const sub = jwtClaims(s.accessToken).sub;
  if (!sub) throw new CliError("The session has no user. Run `login` again.", "NOT_LOGGED_IN");
  return sub;
}
function macDefaultBrowser() {
  try {
    const out2 = execFileSync(
      "defaults",
      [
        "read",
        join(homedir(), "Library/Preferences/com.apple.LaunchServices/com.apple.launchservices.secure"),
        "LSHandlers"
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
    );
    const m = out2.match(/LSHandlerRoleAll = "([^"]+)";\s*LSHandlerURLScheme = https;/);
    return m?.[1]?.toLowerCase() ?? null;
  } catch {
    return null;
  }
}
function openBrowser(url) {
  try {
    if (process.platform === "darwin") {
      const def = macDefaultBrowser();
      if (!def || def.includes("safari")) {
        for (const app of ["Google Chrome", "Arc", "Microsoft Edge", "Brave Browser", "Chromium", "Firefox"]) {
          if (existsSync(`/Applications/${app}.app`)) {
            spawn("open", ["-a", app, url], { stdio: "ignore", detached: true }).unref();
            return true;
          }
        }
      }
    }
    const [command, args] = openCommand(url);
    spawn(command, args, { stdio: "ignore", detached: true }).unref();
    return true;
  } catch {
    return false;
  }
}
function openCommand(url, platform = process.platform) {
  if (platform === "darwin") return ["open", [url]];
  if (platform === "win32") return ["rundll32", ["url.dll,FileProtocolHandler", url]];
  return ["xdg-open", [url]];
}
function openUrl(url) {
  return openBrowser(url);
}
var SUPABASE_URL = process.env.FLOWITH_SUPABASE_URL || "https://aibdxsebwhalbnugsqel.supabase.co";
var SUPABASE_KEY = process.env.FLOWITH_SUPABASE_KEY || "sb_publishable_qPCinc8LE8ChpdT7Pf79tQ_eryz5udr";
function browserElsewhere(env = process.env, platform = process.platform) {
  if (env.SSH_CONNECTION || env.SSH_CLIENT || env.SSH_TTY) return true;
  return platform === "linux" && !env.DISPLAY && !env.WAYLAND_DISPLAY && !env.WSL_DISTRO_NAME;
}
var supabaseUrlOf = (accessToken) => {
  const iss = jwtClaims(accessToken).iss;
  return typeof iss === "string" && /^https:\/\/[^/]+\/auth\/v1$/.test(iss) ? iss.slice(0, -"/auth/v1".length) : SUPABASE_URL;
};
async function login(agent, log2, opts = {}) {
  const site = siteUrl(opts.site);
  if (!opts.code && !browserElsewhere()) {
    try {
      const worker2 = workerFor(site);
      const tokens = await oauthLogin({
        worker: worker2,
        agent,
        resource: mcpUrlFor(site),
        openBrowser,
        open: opts.open !== false,
        log: log2
      });
      const s = {
        site,
        supabaseUrl: supabaseUrlOf(tokens.accessToken),
        supabaseKey: SUPABASE_KEY,
        accessToken: tokens.accessToken,
        ...tokens.refreshToken ? { refreshToken: tokens.refreshToken } : {},
        workerURL: worker2,
        oauthClientId: tokens.clientId,
        checkedAt: Date.now(),
        savedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
      saveSession(s);
      return s;
    } catch (e) {
      if (!(e instanceof LoopbackUnavailable)) throw e;
      log2("This computer can't take the answer on 127.0.0.1, so the sign-in uses a code instead.");
    }
  }
  return loginWithCode(agent, log2, opts);
}
async function loginWithCode(agent, log2, opts = {}) {
  const { Realtime: Realtime2, loginKeys: loginKeys2, openSealed: openSealed2, ackProof: ackProof2, loginCode: loginCode2, verificationCode: verificationCode2 } = await Promise.resolve().then(() => (init_realtime(), realtime_exports));
  const site = siteUrl(opts.site);
  const nonce = crypto.randomUUID();
  const code = loginCode2();
  const keys = await loginKeys2();
  const topic = `cli-login:${code}`;
  const relay = new Realtime2(SUPABASE_URL, SUPABASE_KEY);
  try {
    await relay.connect();
    await relay.join(topic);
  } catch (e) {
    relay.close();
    throw new CliError(
      `Login couldn't reach Flowith's realtime service (${e.message}). Check the network and run \`login\` again.`,
      "LOGIN_UNAVAILABLE"
    );
  }
  return new Promise((resolve6, reject) => {
    let done = false;
    const finish2 = (fn) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      setTimeout(() => relay.close(), 300);
      fn();
    };
    const accept = (d) => {
      if (!d || d.nonce !== nonce || !d.accessToken) return false;
      const s = {
        site,
        supabaseUrl: d.supabaseUrl,
        supabaseKey: d.supabaseKey,
        accessToken: d.accessToken,
        ...d.refreshToken ? { refreshToken: d.refreshToken } : {},
        workerURL: (d.workerURL || workerFor(site)).replace(/\/$/, ""),
        ...d.activeConvId ? { canvas: d.activeConvId } : {},
        ...d.sessionId && d.agentKey ? { botSessionId: d.sessionId, agentKey: d.agentKey } : {},
        savedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
      saveSession(s);
      finish2(() => resolve6(s));
      return true;
    };
    const refuse = (type) => {
      if (type === "denied")
        finish2(() => reject(new CliError("You declined the connection in the browser.", "LOGIN_DENIED")));
      if (type === "not_logged_in")
        finish2(
          () => reject(
            new CliError("Not signed in to Flowith in that browser. Sign in, then run `login` again.", "NOT_LOGGED_IN")
          )
        );
    };
    relay.on(topic, "cli_login", async (payload) => {
      if (payload?.type === "sealed" && payload.epk && payload.iv && payload.ct) {
        try {
          const opened2 = await openSealed2(keys.privateKey, code, payload);
          const message = opened2.message;
          if (message.type === "session" && message.data && accept(message.data))
            relay.broadcast(topic, "cli_login_ack", await ackProof2(opened2.key, code, nonce));
        } catch {
        }
      } else if (payload?.type === "denied" || payload?.type === "not_logged_in") {
        relay.broadcast(topic, "cli_login_ack", { ok: true });
        refuse(payload.type);
      }
    });
    const params = new URLSearchParams({ cli_nonce: nonce, cli_bot: agent, cli_code: code, cli_key: keys.publicKey });
    const url = `${site}/blank?${params}`;
    const timer = setTimeout(
      () => finish2(
        () => reject(
          new CliError(
            `No answer from the browser within ${Math.round(OAUTH_WAIT_MS / 6e4)} minutes. Run \`login\` again and click Allow on the Flowith page.`,
            "LOGIN_TIMEOUT"
          )
        )
      ),
      OAUTH_WAIT_MS
    );
    const opened = opts.open !== false && openBrowser(url);
    log2(
      [
        opened ? "Opened Flowith in your browser — sign in if asked, then click Allow." : "Open this link in a browser, sign in and click Allow:",
        `When the page asks, type this code: ${verificationCode2(code)}`,
        opened ? `If nothing opened, visit: ${url}` : url
      ].join("\n")
    );
  });
}

// scripts/lib/video-cost.ts
init_http();
var PRICED = [
  "prompt",
  "imageURL",
  "keyFrames",
  "image_urls",
  "video_urls",
  "audio_urls",
  "aspect_ratio",
  "duration",
  "audio",
  "resolution",
  "draft"
];
async function videoPrice(api, convId, body, sources) {
  const input = Object.fromEntries(
    PRICED.filter((k) => body[k] !== void 0).map((k) => [k, k === "duration" ? Number(body[k]) : body[k]])
  );
  let credits;
  try {
    const answer = await worker(api, "/video/price", {
      json: {
        kind: "video",
        model: body.model,
        input,
        ...convId && /^[0-9a-f-]{36}$/i.test(convId) ? { conversationId: convId } : {}
      },
      read: true,
      timeoutMs: 2e4
    });
    if (typeof answer?.credits !== "number") return void 0;
    credits = answer.credits;
  } catch {
    return void 0;
  }
  if (sources?.count && /^seedance-2\./.test(String(body.model))) {
    const out2 = Number(body.duration);
    if (sources.seconds === void 0 || !(out2 > 0)) return void 0;
    credits *= (out2 + sources.seconds) / out2;
  }
  return Math.ceil(credits * 100) / 100;
}
function listPrice(m) {
  if (m.estimatedPricePer5s) return { credits: Math.ceil(m.estimatedPricePer5s), at: "480p" };
  const res = m.supportedResolutions?.includes("720p") ? "720p" : m.supportedResolutions?.[0];
  const rate = res && m.pricePerSecondByResolution?.[res] || m.pricePerSecond;
  const perSecond = rate?.audioOn ?? rate?.audioOff;
  return perSecond ? { credits: Math.ceil(perSecond * 5 / 1e3), at: res && m.pricePerSecondByResolution?.[res] ? res : void 0 } : void 0;
}

// scripts/lib/catalog.ts
var TTL_MS = 10 * 6e4;
async function fetchCatalog(workerURL, opts = {}) {
  const file = join2(home(), "models-cache.json");
  if (!opts.fresh && existsSync2(file)) {
    try {
      const c = JSON.parse(readFileSync3(file, "utf8"));
      if (c.workerURL === workerURL && Date.now() - c.at < TTL_MS && c.models) return c.models;
    } catch {
    }
  }
  const resp = await fetch(`${workerURL.replace(/\/$/, "")}/models?logo=0&desc=1`, {
    signal: AbortSignal.timeout(2e4)
  });
  if (!resp.ok) throw new CliError(`Could not load the model list (HTTP ${resp.status}).`, "SERVER_ERROR");
  const models = await resp.json();
  try {
    mkdirSync2(home(), { recursive: true });
    writeFileSync2(file, JSON.stringify({ workerURL, at: Date.now(), models }));
  } catch {
  }
  return models;
}
var kindOfModel = (m) => {
  if (m.media === "tool") return "audio";
  if (m.media === "text" || m.media === "image" || m.media === "video") return m.media;
  return void 0;
};
function modelsOf(catalog, kind) {
  return Object.entries(catalog).filter(([, m]) => kindOfModel(m) === kind && !m.comingSoon).sort(([, a], [, b]) => (a.sort ?? 999) - (b.sort ?? 999));
}
function defaultModel(catalog, kind) {
  if (kind === "video") {
    for (const id of ["seedance-2.5-flash", "seedance-2.5"]) if (catalog[id] && !catalog[id].comingSoon) return id;
  }
  if (kind === "text" && catalog["gemini-3.8-flash"] && !catalog["gemini-3.8-flash"].comingSoon)
    return "gemini-3.8-flash";
  const first = modelsOf(catalog, kind)[0]?.[0];
  if (!first) throw new CliError(`No ${kind} models are offered right now.`, "INVALID_MODEL");
  return first;
}
var norm = (s) => s.toLowerCase().replace(/[\s._/-]+/g, "");
function resolveModel(catalog, kind, wanted) {
  const id = wanted ?? defaultModel(catalog, kind);
  const list = modelsOf(catalog, kind);
  const hit = list.find(([k]) => k === id) ?? list.find(([k, m]) => norm(k) === norm(id) || m.title && norm(m.title) === norm(id)) ?? (() => {
    const partial = list.filter(
      ([k, m]) => norm(k).includes(norm(id)) || m.title && norm(m.title).includes(norm(id))
    );
    return partial.length === 1 ? partial[0] : void 0;
  })();
  if (!hit) {
    throw new CliError(
      `"${id}" is not a ${kind} model on the canvas. Choose one of: ${list.map(([k]) => k).join(", ")}`,
      "INVALID_MODEL",
      { available: list.map(([k]) => k) }
    );
  }
  return { id: hit[0], model: hit[1] };
}
function pick(flag2, value, allowed) {
  if (value === void 0) return void 0;
  if (!allowed?.length) throw new CliError(`This model takes no --${flag2}; leave it out.`, "INVALID_PARAM");
  const hit = allowed.find((a) => a.toLowerCase() === value.toLowerCase());
  if (!hit)
    throw new CliError(`--${flag2} "${value}" is not offered. Choose one of: ${allowed.join(", ")}`, "INVALID_PARAM", {
      allowed
    });
  return hit;
}
var usesSizeMatrix = (m) => Boolean(m.sizeMatrix?.sizes && Object.keys(m.sizeMatrix.sizes).length);
function videoParams(id, m, p) {
  const has2 = (list, v) => list?.some((x) => x.toLowerCase() === v) ?? false;
  const ratio = p.ratio ?? (has2(m.supportedAspectRatios, "16:9") ? "16:9" : void 0);
  const offered = (m.supportedDurations ?? []).filter((d) => d !== "-1").sort((x, y) => Number(x) - Number(y));
  const duration = p.duration ?? (has2(m.supportedDurations, "5") ? "5" : offered[0]);
  let resolution = p.resolution;
  if (p.draft) {
    if (!m.supportsDraft) throw new CliError(`${id} has no draft mode.`, "INVALID_PARAM");
    resolution = "480p";
  } else if (!resolution && has2(m.supportedResolutions, "720p")) resolution = "720p";
  return {
    aspect_ratio: pick("ratio", ratio, m.supportedAspectRatios),
    duration: pick("duration", duration, m.supportedDurations),
    resolution: pick("resolution", resolution, m.supportedResolutions)
  };
}
function pictureAtRequest(m, size, refs = 0) {
  const table = m.estimatedPriceBySize;
  if (!table) return void 0;
  const named2 = size ? Object.keys(table).find((k) => k !== "default" && k.toLowerCase() === size.toLowerCase()) : void 0;
  const base3 = table[named2 ?? "default"];
  if (typeof base3 !== "number" || !Number.isFinite(base3)) return void 0;
  const added = m.estimatedReferencePrices;
  return base3 + (refs > 0 && added?.length ? added[Math.min(refs, added.length) - 1] ?? 0 : 0);
}
function estimateCredits(m, p = {}) {
  if (m.media === "image") {
    const exact = pictureAtRequest(m, p.size, p.refs);
    if (exact !== void 0) return exact;
    const byQuality = p.quality ? m.estimatedBreakdown?.find((b) => b.quality === p.quality)?.price : void 0;
    if (byQuality !== void 0) {
      const [w, h] = (p.pixels ?? "1024x1024").split("x").map(Number);
      return Math.round(byQuality * (w && h ? w * h / (1024 * 1024) : 1));
    }
    return m.estimatedPrice ?? (m.price?.completion ? m.price.completion / 1e3 : void 0);
  }
  if (m.media === "tool" && m.audioPricing) {
    if (m.audioPricing.per === "1k_chars" && p.chars) return Math.ceil(m.audioPricing.credits * p.chars / 1e3);
    return m.audioPricing.credits;
  }
  return void 0;
}
function modelLine(id, m) {
  const cols = [id.padEnd(30), (m.title ?? "").padEnd(24)];
  const flags2 = [];
  if (m.media === "image") {
    const ratios = usesSizeMatrix(m) ? m.sizeMatrix.ratios ?? Object.keys(m.sizeMatrix.sizes) : m.supportedAspectRatios ?? [];
    const sizes = usesSizeMatrix(m) ? m.sizeMatrix.resolutions ?? [] : m.supportedImageSizes ?? [];
    cols.push(`ratios ${ratios.join(",") || "-"}`, `sizes ${sizes.join(",") || "-"}`);
    if (m.maxReferenceImages) flags2.push(`≤${m.maxReferenceImages} refs`);
    if (m.supportedImageBackgrounds?.includes("transparent")) flags2.push("transparent");
    if (m.supportedQualities?.length) flags2.push(`quality ${m.supportedQualities.join("/")}`);
    const c = estimateCredits(m);
    if (c !== void 0) flags2.push(`~${Math.round(c)} cr`);
  } else if (m.media === "video") {
    const d = m.supportedDurations?.filter((x) => x !== "-1") ?? [];
    cols.push(
      `ratios ${(m.supportedAspectRatios ?? []).join(",") || "-"}`,
      `${d.length ? `${d[0]}–${d[d.length - 1]}s` : "-"}`,
      `${(m.supportedResolutions ?? []).join(",") || "-"}`
    );
    if (m.supportsAudio) flags2.push("sound");
    if (m.supportedKeyframe) flags2.push("first+last frame");
    const l = m.referenceAssetLimits;
    if (l) flags2.push(`refs ${l.image} img/${l.video} video/${l.audio} audio`);
    if (m.supportsDraft) flags2.push("draft");
    const p = listPrice(m);
    if (p) flags2.push(`~${p.credits} cr/5s${p.at ? ` ${p.at}` : ""}`);
  } else if (m.media === "tool") {
    if (m.audioPricing)
      flags2.push(`${m.audioPricing.credits} cr/${m.audioPricing.per === "1k_chars" ? "1k chars" : "song"}`);
  } else {
    if (m.supportsImageInput) flags2.push("reads images");
    if (m.price?.prompt !== void 0) flags2.push(`$${m.price.prompt}/$${m.price.completion} per M tokens`);
  }
  if (m.tier === "t1") flags2.push("advanced");
  if (m.newest) flags2.push("new");
  return [...cols, flags2.join(" · ")].join("  ");
}

// scripts/cli/context.ts
init_desk();

// scripts/lib/generate.ts
init_desk();
init_http();

// scripts/lib/reference-names.ts
var SEEDANCE_KIND_WORDS = { image: "图片", video: "视频", audio: "音频" };
var seedanceReferenceName = (kind, index) => `${SEEDANCE_KIND_WORDS[kind]}${index}`;
var H3_KIND_WORDS = { image: "Picture", video: "Video", audio: "Audio" };
var minimaxH3ReferenceName = (kind, index) => `<${H3_KIND_WORDS[kind]} ${index}>`;
var geminiOmniReferenceName = (kind, index) => `<${kind.toUpperCase()}_REF_${index - 1}>`;
var klingReferenceName = (kind, index) => `@${kind}_${index}`;
var KIND_OF = {
  image: "image",
  picture: "image",
  video: "video",
  audio: "audio",
  图片: "image",
  图像: "image",
  图: "image",
  视频: "video",
  音频: "audio"
};
var kindOf2 = (word) => KIND_OF[word.toLowerCase()];
var NOT_A_NAME = String.raw`(?!\d|\.\d|\s*[:：/×*]\s*\d|[秒张个帧%]|(?:s|k|p|fps)(?![A-Za-z]))`;
var LATIN_EDGE = "(?<![A-Za-z0-9_])";
var LATIN_END = String.raw`(?![A-Za-z0-9_]|\.[A-Za-z0-9])`;
var SPELLINGS = [
  // <Image_1>, <video 2> (BytePlus's templates), <Picture 1> (MiniMax's): the brackets go with it
  /<\s?(image|picture|video|audio)[\s_]?(\d{1,2})\s?>/giu,
  // @Image1, @image 1, @Image_1, @图片1, @图片 1, @视频1, @音频 1, @图1
  new RegExp(String.raw`@\s?(image|video|audio|图片|图像|图|视频|音频)[\s_]?(\d{1,2})${NOT_A_NAME}`, "giu"),
  // Image1, IMAGE1, image_1
  new RegExp(String.raw`${LATIN_EDGE}(image|video|audio)_?(\d{1,2})${NOT_A_NAME}${LATIN_END}`, "giu")
];
var HAN_OR_WORD = /[\p{Script=Han}A-Za-z0-9]/u;
var LINK = /\b(?:https?|data|blob):[!-~]+|(?<=^|[\s("'])\.{0,2}\/[\w.-]+(?:\/[\w.-]+)*/giu;
var nameMediaReferences = (text, nameOf2, kinds = ["image", "video", "audio"]) => {
  const links = Array.from(text.matchAll(LINK), (match) => ({
    start: match.index,
    end: match.index + match[0].length
  }));
  const hits = [];
  for (const pattern of SPELLINGS) {
    for (const match of text.matchAll(pattern)) {
      const kind = kindOf2(match[1]);
      if (!kinds.includes(kind)) continue;
      const start = match.index;
      const end = start + match[0].length;
      if ([...hits, ...links].some((span) => start < span.end && end > span.start)) continue;
      hits.push({ start, end, kind, index: Number(match[2]) });
    }
  }
  hits.sort((a, b) => a.start - b.start);
  let out2 = "";
  let at = 0;
  const references = [];
  for (const hit of hits) {
    const name = nameOf2(hit.kind, hit.index);
    const before = text.slice(at, hit.start);
    const latin = /^[A-Za-z<]/.test(name);
    const padBefore = latin && HAN_OR_WORD.test(before.slice(-1) || out2.slice(-1)) && !/\s$/.test(before) ? " " : "";
    const next = text.charAt(hit.end);
    const padAfter = latin && next && HAN_OR_WORD.test(next) ? " " : "";
    out2 += `${before}${padBefore}${name}${padAfter}`;
    at = hit.end;
    references.push({ kind: hit.kind, index: hit.index, name });
  }
  return { text: out2 + text.slice(at), references };
};

// scripts/lib/generate.ts
var hasHan = (s) => new RegExp("\\p{Script=Han}", "u").test(s);
function titleFrom(prompt, max = hasHan(prompt) ? 14 : 28) {
  const flat = prompt.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\s+/g, " ").trim();
  const first = flat.split(/(?<=[。！？.!?])\s*/u)[0] ?? flat;
  const s = first.length <= max ? first : first.slice(0, max).replace(/[，,、\s]+\S*$/u, "") || first.slice(0, max);
  return s.replace(/[。.!！?？,，:：;；]+$/u, "") || "Untitled";
}
function videoNamer(id, m) {
  if (/seedance-2\.(0|5)/.test(id)) return seedanceReferenceName;
  if (id === "muse-video") return seedanceReferenceName;
  if (id.startsWith("kling-video/v4")) return klingReferenceName;
  if (!m.referenceAssetLimits) return void 0;
  if (id.startsWith("gemini-omni")) return geminiOmniReferenceName;
  if (id.startsWith("minimax-h3")) return minimaxH3ReferenceName;
  return void 0;
}
function nameReferences(prompt, namer, counts, offset = {}) {
  const shifted = (kind, index) => namer(kind, index + (offset[kind] ?? 0));
  const { text, references } = nameMediaReferences(prompt, shifted);
  const unsent = references.filter((r) => r.index < 1 || r.index > counts[r.kind]);
  if (unsent.length) {
    const sent = ["image", "video", "audio"].filter((k) => counts[k]).map((k) => `${counts[k]} ${k}`);
    throw new CliError(
      `The prompt names ${unsent.map((r) => `${r.kind}${r.index}`).join(", ")}, but only ${sent.join(", ") || "no references"} are sent. Number references per kind in --ref order (@image1, @video1, @audio1).`,
      "INVALID_PARAM"
    );
  }
  const named2 = new Set(references.map((r) => `${r.kind}${r.index}`));
  const missing = [];
  for (const kind of ["image", "video", "audio"])
    for (let i = 1; i <= counts[kind]; i++) if (!named2.has(`${kind}${i}`)) missing.push(shifted(kind, i));
  return [text.trim(), missing.join(" ")].filter(Boolean).join(" ");
}
function videoRequest(job, nodeId, convId, parentNodeId, position) {
  const { model: m, modelId: id } = job;
  const params = videoParams(id, m, {
    ratio: job.ratio,
    duration: job.duration,
    resolution: job.resolution,
    draft: job.draft
  });
  for (const f of [job.first, job.last])
    if (f && f.media !== "image") throw new CliError("--first / --last take pictures.", "INVALID_PARAM");
  if (job.last && !job.first) throw new CliError("--last needs --first.", "INVALID_PARAM");
  if (job.last && !m.supportedKeyframe) throw new CliError(`${id} doesn't take a last frame.`, "INVALID_PARAM");
  if (job.first && m.supportsImageInput === false)
    throw new CliError(`${id} is text-to-video only; drop --first.`, "INVALID_PARAM");
  const kling = id.startsWith("kling-video/v4");
  if (!kling && (job.first || job.last) && job.refs.length)
    throw new CliError(
      "Frames (--first/--last) and --ref can't be combined on this model; use one or the other.",
      "INVALID_PARAM"
    );
  const counts = { image: 0, video: 0, audio: 0 };
  const urls = { image_urls: [], video_urls: [], audio_urls: [] };
  for (const r of job.refs) {
    if (r.media === "file") throw new CliError(`${r.name}: references are pictures, clips or sounds.`, "INVALID_PARAM");
    counts[r.media]++;
    urls[`${r.media}_urls`].push(r.url);
  }
  let prompt = job.prompt.trim();
  let imageURL = job.first?.url;
  const namer = videoNamer(id, m);
  if (job.refs.length) {
    const limits = m.referenceAssetLimits;
    if (!namer || !limits) {
      if (job.refs.length > 1 || counts.image !== 1)
        throw new CliError(`${id} takes one reference picture (as its first frame); use --first.`, "INVALID_PARAM");
      imageURL = urls.image_urls[0];
      urls.image_urls = [];
    } else {
      if (job.refs.length > limits.total)
        throw new CliError(`${id} takes at most ${limits.total} references.`, "INVALID_PARAM");
      for (const k of ["image", "video", "audio"])
        if (counts[k] > limits[k])
          throw new CliError(`${id} takes at most ${limits[k]} ${k} references; ${counts[k]} given.`, "INVALID_PARAM");
      const offset = kling ? { image: Number(Boolean(job.first)) + Number(Boolean(job.last)) } : {};
      prompt = nameReferences(prompt, namer, counts, offset);
    }
  }
  if (job.operation) {
    if (!id.startsWith("gemini-omni"))
      throw new CliError("--extend / --edit-video work with Gemini Omni models.", "INVALID_PARAM");
    if (urls.video_urls.length !== 1)
      throw new CliError("--extend / --edit-video take exactly one clip.", "INVALID_PARAM");
  }
  const keyFrames = job.first && job.last ? [job.first.url, job.last.url] : void 0;
  const audio = kling ? void 0 : job.audio ?? (m.supportsAudio ? true : void 0);
  const body = {
    target_feature: "video_generation",
    nodeId,
    convId,
    parentNodeId,
    position,
    model: id,
    prompt,
    ...keyFrames ? { keyFrames } : imageURL ? { imageURL } : {},
    ...urls.image_urls.length ? { image_urls: urls.image_urls } : {},
    ...urls.video_urls.length ? { video_urls: urls.video_urls } : {},
    ...urls.audio_urls.length ? { audio_urls: urls.audio_urls } : {},
    ...params.aspect_ratio ? { aspect_ratio: params.aspect_ratio } : {},
    ...params.duration ? { duration: params.duration } : {},
    ...params.resolution ? { resolution: params.resolution } : {},
    ...audio !== void 0 ? { audio } : {},
    ...job.draft ? { draft: true } : {},
    ...job.operation ? { video_operation: job.operation } : {}
  };
  return { body, params, audio };
}
function videoCardData(job, title, params, audio) {
  const refCards = [job.first, job.last, ...job.refs].flatMap((r) => r?.card ? [r.card.id] : []);
  const base3 = job.first?.card ?? (job.operation ? job.refs[0]?.card : void 0);
  return {
    value: "",
    title,
    isImage: false,
    mode: "video_generation",
    status: "running",
    model: job.modelId,
    prompt: job.prompt,
    aspect_ratio: params.aspect_ratio && params.aspect_ratio !== "adaptive" && params.aspect_ratio !== "auto" ? params.aspect_ratio : "16:9",
    ...params.duration ? { duration: params.duration } : {},
    ...params.resolution ? { resolution: params.resolution } : {},
    ...audio !== void 0 ? { audio } : {},
    ...job.draft ? { draft: true } : {},
    ...base3 ? { [base3.kind === "video" ? "baseVideoNodeId" : "baseImageNodeId"]: base3.id } : {},
    ...refCards.length ? { promptReferenceNodes: [...new Set(refCards)].map((id) => ({ id, value: "" })) } : {}
  };
}
var PATH = { image: "/image_gen/async", video: "/video/async", text: "/completion/async?mode=general" };
async function send(api, kind, body) {
  await worker(api, PATH[kind], { json: body, timeoutMs: 18e4 });
}
function resultOf(card) {
  const d = card.data;
  let status = card.kind === "group" || card.status === "finished" ? "finished" : card.status === "failed" ? "failed" : "running";
  let code;
  let error = card.error;
  if (card.type === "22") {
    status = "failed";
    code = "NO_CREDITS";
    error = str(d.errorMessage) || str(d.creditFailureReason) || "Not enough credits";
  } else if (card.type === "25") {
    status = "failed";
    code = "MODEL_LOCKED";
    error = str(d.errorMessage) || "This model needs a higher plan";
  } else if (status === "failed") {
    const type = typeof d.error_type === "string" && d.error_type ? d.error_type.toUpperCase().replace(/[^A-Z0-9]+/g, "_") : void 0;
    code = ["NO_CREDITS", "MODEL_LOCKED", "RATE_LIMITED", "FORBIDDEN"].includes(String(d.error_code)) ? String(d.error_code) : type === "CONTENT_POLICY" || type === "INVALID_INPUT" ? type : "GENERATION_FAILED";
  }
  if (status === "finished" && (card.kind === "image" || card.kind === "video" || card.kind === "audio") && !card.url)
    status = "running";
  return {
    ref: card.ref,
    id: card.id,
    kind: card.kind,
    status,
    ...card.title ? { title: card.title } : {},
    ...card.model ? { model: card.model } : {},
    ...card.url ? { url: card.url } : {},
    ...card.preview ? { preview: card.preview } : {},
    ...card.text && status === "finished" ? { text: card.text } : {},
    ...error && status === "failed" ? { error } : {},
    ...code ? { code } : {},
    ...card.ratio ? { ratio: card.ratio } : {},
    ...card.groupId ? { groupId: card.groupId.slice(0, 8) } : {}
  };
}
async function waitFor(api, ids, opts) {
  const deadline = Date.now() + opts.timeoutMs;
  let delay = 2500;
  let latest = /* @__PURE__ */ new Map();
  for (; ; ) {
    try {
      const rows = await fetchRowsById(api, ids);
      latest = new Map(cardsFrom(rows).map((c) => [c.id, resultOf(c)]));
      for (const id of ids) {
        if (!latest.has(id)) latest.set(id, { ref: id.slice(0, 8), id, kind: "?", status: "removed" });
      }
    } catch (e) {
      if (e instanceof CliError && e.code === "NOT_LOGGED_IN") throw e;
    }
    const results = ids.map(
      (id) => latest.get(id) ?? { ref: id.slice(0, 8), id, kind: "?", status: "running" }
    );
    const settled2 = results.filter((r) => r.status !== "running").length;
    opts.onTick?.(settled2, ids.length);
    const timeLeft = deadline - Date.now();
    if (settled2 === ids.length || timeLeft <= 0) return results;
    await sleep(Math.min(delay, timeLeft));
    delay = Math.min(delay + 500, 6e3);
  }
}
function errorTypeOf(code) {
  if (code === "CONTENT_POLICY") return "content_policy";
  if (code === "RATE_LIMITED") return "provider_rate_limit";
  if (code === "TIMEOUT") return "provider_timeout";
  if (code === "INVALID_PARAM" || code === "INVALID_INPUT" || code === "INVALID_MODEL" || code === "BAD_REQUEST")
    return "invalid_request";
  return code ? "provider_error" : "provider_network";
}
async function failCard(api, card, data, failure) {
  const { patch: patch2 } = await Promise.resolve().then(() => (init_write(), write_exports));
  const error = failure instanceof Error ? failure.message : String(failure);
  const code = failure instanceof CliError ? failure.code : void 0;
  const body = failure instanceof CliError && failure.data && typeof failure.data === "object" ? failure.data : {};
  const text = (v) => typeof v === "string" && v ? v : void 0;
  let fields;
  if (code === "NO_CREDITS" && body.reason === "is_free_user" && body.modelTier === "t1") {
    fields = {
      type: "25",
      data: {
        ...data,
        status: "failed",
        attemptedModel: text(body.model) ?? data.model,
        httpCode: 402,
        errorMessage: text(body.error)
      }
    };
  } else if (code === "NO_CREDITS") {
    fields = {
      type: "22",
      data: {
        ...data,
        status: "failed",
        ...text(body.model) ? { model: body.model, attemptedModel: body.model } : {},
        ...text(body.modelTier) ? { modelTier: body.modelTier } : {},
        ...text(body.target_feature) ? { targetFeature: body.target_feature } : {},
        ...text(body.reason) ? { creditFailureReason: body.reason } : {},
        ...text(body.stage) ? { creditFailureStage: body.stage } : {},
        ...text(body.code) ? { creditFailureCode: body.code } : {},
        errorMessage: text(body.error) ?? error
      }
    };
  } else {
    const errorType = errorTypeOf(code);
    const image = card.type === "2" && data.isImage === true;
    fields = {
      data: {
        ...data,
        status: "failed",
        error,
        error_type: errorType,
        ...code ? { error_code: code } : {},
        ...image ? { value: JSON.stringify({ value: errorType, error_type: errorType, error }) } : {}
      }
    };
  }
  await patch2(api, card, fields, { asRead: data }).catch(() => {
  });
}

// scripts/cli/context.ts
init_http();

// scripts/lib/ledger.ts
init_http();
import { mkdirSync as mkdirSync3, readFileSync as readFileSync4, readdirSync, renameSync as renameSync2, statSync, unlinkSync as unlinkSync2, writeFileSync as writeFileSync3 } from "node:fs";
import { join as join3 } from "node:path";
var SLACK_MS = 2e3;
var KEEP_MS = 14 * 24 * 36e5;
var dir = () => join3(home(), "sent");
var fileOf = (card) => join3(dir(), `${card.replace(/[^0-9a-f-]/gi, "")}.json`);
function noteSent(sent) {
  mkdirSync3(dir(), { recursive: true });
  const tmp = `${fileOf(sent.card)}.${process.pid}.tmp`;
  writeFileSync3(tmp, JSON.stringify(sent), { mode: 384 });
  renameSync2(tmp, fileOf(sent.card));
  if (Math.random() < 0.05) {
    for (const name of readdirSync(dir())) {
      const path = join3(dir(), name);
      try {
        if (Date.now() - statSync(path).mtimeMs > KEEP_MS) unlinkSync2(path);
      } catch {
      }
    }
  }
}
function sentOf(cards) {
  return cards.flatMap((card) => {
    try {
      return [JSON.parse(readFileSync4(fileOf(card), "utf8"))];
    } catch {
      return [];
    }
  });
}
var creditsOf = (r) => r.billing_unit_price != null ? r.tokens_used * r.billing_unit_price / 1e3 : r.tokens_used / 1e3;
async function usageOf(api, conv) {
  const res = await worker(api, `/user/model-usage/group-records?groupIds=${conv}`);
  return res?.data ?? [];
}
function attemptsOf(records) {
  const first = /* @__PURE__ */ new Map();
  for (const r of records) {
    const at = Date.parse(r.created_at);
    const known = first.get(r.req_id);
    if (!known || at < known.at) first.set(r.req_id, { model: r.model, at });
  }
  return [...first].map(([id, a]) => ({ id, ...a }));
}
function attemptsBetween(records, model, from, to) {
  return attemptsOf(records).filter((a) => a.model === model && a.at >= from - SLACK_MS && a.at <= to + SLACK_MS);
}
function chargeOf(all, records, expected) {
  const sends = all.filter((s) => s.answer !== "claiming");
  if (sends.length < expected)
    return {
      unknown: "the CLI ties charges only to pictures and clips it sent from this machine (not card tools, or cards made elsewhere); `spent` shows the canvas's charges"
    };
  if (sends.some((s) => s.kind === "text"))
    return {
      unknown: "text is charged by its tokens when the answer finishes, not tied to a request; `spent` shows the canvas's charges"
    };
  const lost = sends.find((s) => s.answer === "lost");
  if (lost) return { unknown: `no answer came back for ${lost.card.slice(0, 8)}, so its charge can't be told apart` };
  const claimed = /* @__PURE__ */ new Set();
  const taken2 = sends.filter((s) => s.answer !== "refused");
  for (const model of new Set(taken2.map((s) => s.model))) {
    const batch = taken2.filter((s) => s.model === model);
    const from = Math.min(...batch.map((s) => s.from));
    const to = Math.max(...batch.map((s) => s.to));
    const during = attemptsBetween(records, model, from, to);
    if (during.length !== batch.length) {
      return {
        unknown: during.length > batch.length ? `${during.length} ${model} charges began on this canvas while ${batch.length} were sent (something else ran it at the same moment)` : `${batch.length - during.length} of the ${model} charges haven't shown up yet`
      };
    }
    for (const a of during) claimed.add(a.id);
  }
  const credits = records.filter((r) => claimed.has(r.req_id)).reduce((sum, r) => sum + creditsOf(r), 0);
  return { credits: Math.round(credits * 100) / 100 };
}

// scripts/lib/media.ts
init_http();
import { mkdirSync as mkdirSync4, readFileSync as readFileSync5, statSync as statSync2, writeFileSync as writeFileSync4 } from "node:fs";
import { basename, dirname, extname, join as join4, resolve } from "node:path";
var EXT = {
  jpg: { mime: "image/jpeg", media: "image" },
  jpeg: { mime: "image/jpeg", media: "image" },
  png: { mime: "image/png", media: "image" },
  webp: { mime: "image/webp", media: "image" },
  gif: { mime: "image/gif", media: "image" },
  avif: { mime: "image/avif", media: "image" },
  heic: { mime: "image/heic", media: "image" },
  bmp: { mime: "image/bmp", media: "image" },
  mp4: { mime: "video/mp4", media: "video" },
  mov: { mime: "video/quicktime", media: "video" },
  webm: { mime: "video/webm", media: "video" },
  m4v: { mime: "video/x-m4v", media: "video" },
  mp3: { mime: "audio/mpeg", media: "audio" },
  wav: { mime: "audio/wav", media: "audio" },
  m4a: { mime: "audio/mp4", media: "audio" },
  aac: { mime: "audio/aac", media: "audio" },
  flac: { mime: "audio/flac", media: "audio" },
  ogg: { mime: "audio/ogg", media: "audio" },
  pdf: { mime: "application/pdf", media: "file" }
};
var isUrl = (s) => /^https?:\/\//i.test(s);
var extOf = (s) => extname((isUrl(s) ? s.split(/[?#]/)[0] : s) ?? "").slice(1).toLowerCase();
var mediaOf = (s) => EXT[extOf(s)]?.media ?? "file";
var mimeOf = (s) => EXT[extOf(s)]?.mime ?? "application/octet-stream";
var MAX_BYTES = { video: 100 << 20, image: 30 << 20, audio: 30 << 20, file: 30 << 20 };
async function upload(api, path, convId) {
  let size;
  try {
    size = statSync2(path).size;
  } catch {
    throw new CliError(`No such file: ${path}`, "INVALID_PARAM");
  }
  const name = basename(path);
  const info = EXT[extOf(name)] ?? { mime: "application/octet-stream", media: "file" };
  if (size > MAX_BYTES[info.media])
    throw new CliError(
      `${name} is ${(size / 2 ** 20).toFixed(1)} MB; the limit for ${info.media} is ${MAX_BYTES[info.media] / 2 ** 20} MB.`,
      "INVALID_PARAM"
    );
  const form = new FormData();
  form.append("file", new Blob([readFileSync5(path)], { type: info.mime }), name);
  form.append("type", info.media === "image" ? "image" : extOf(name) || "file");
  if (convId) form.append("conv_id", convId);
  const out2 = await worker(api, "/file/store", { body: form, timeoutMs: 3e5 });
  if (!out2?.url) throw new CliError(`Upload of ${name} returned no URL.`, "SERVER_ERROR");
  return { url: out2.url, name, media: info.media };
}
async function toUrl(api, input, convId, hint) {
  if (isUrl(input)) {
    const name = input.split("/").pop()?.split(/[?#]/)[0] || "file";
    const media = mediaOf(name);
    return { url: input, name, media: media === "file" && hint ? hint : media };
  }
  return upload(api, resolve(input), convId);
}
async function download(url, path) {
  const resp = await fetch(url, { signal: AbortSignal.timeout(3e5) });
  if (!resp.ok) throw new CliError(`Download failed (HTTP ${resp.status}): ${url}`, "SERVER_ERROR");
  const buf = Buffer.from(await resp.arrayBuffer());
  mkdirSync4(dirname(path), { recursive: true });
  writeFileSync4(path, buf);
  return { file: path, bytes: buf.length };
}
function fileFor(dir2, ref, title, url, fallbackExt) {
  const ext = extOf(url) || fallbackExt;
  const slug2 = (title ?? "").normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return join4(resolve(dir2), `${ref}${slug2 ? `-${slug2}` : ""}.${ext}`);
}

// scripts/cli/context.ts
async function context(a) {
  const session = await activeSession();
  return { session, api: apiOf(session, agentName(a)), userId: userIdOf(session), site: session.site };
}
async function canvasOf(ctx, a, opts = {}) {
  const ref = flag(a, "canvas") ?? process.env.FLOWITH_CANVAS;
  if (ref) {
    const found = await resolveCanvas(ctx.api, ctx.userId, ref, ctx.site);
    const c = found.team_id === void 0 ? await getCanvas(ctx.api, found.id) : found;
    return { id: c.id, title: c.title, team: !!c.team_id, teamId: c.team_id ?? void 0 };
  }
  if (ctx.session.canvas) {
    try {
      const c = await getCanvas(ctx.api, ctx.session.canvas);
      return { id: c.id, title: c.title, team: !!c.team_id, teamId: c.team_id ?? void 0 };
    } catch (e) {
      if (!(e instanceof CliError && e.code === "NOT_FOUND")) throw e;
    }
  }
  if (opts.create !== void 0 && mode.dryRun) return { id: "(a new canvas)", title: opts.create, created: true };
  if (opts.create !== void 0) {
    const c = await createCanvas(ctx.api, ctx.userId, opts.create || "Untitled");
    ctx.session.canvas = c.id;
    saveSession(ctx.session);
    log(`New canvas "${c.title}": ${canvasUrl(ctx.site, c.id)}`);
    return { id: c.id, title: c.title, created: true };
  }
  throw new CliError('No canvas chosen. `use <canvas>` an existing one, or `new "title"` to start one.', "NO_CANVAS");
}
async function catalogOf(ctx, fresh = false) {
  return fetchCatalog(ctx.session.workerURL, { fresh });
}
async function toRef(ctx, convId, cards, input, dry = false) {
  if (!isUrl(input) && !existsSync3(resolve2(input))) {
    const card = findCard(cards, input);
    if (!card.url && card.text) return { url: "", name: card.title ?? card.ref, media: "file", card };
    if (!card.url) throw new CliError(`${card.ref} (${card.kind}) has no finished media to use yet.`, "INVALID_PARAM");
    const media = card.kind === "image" || card.kind === "video" || card.kind === "audio" ? card.kind : mediaOf(card.url);
    return { url: card.url, name: card.title ?? card.ref, media, card };
  }
  if (dry && !isUrl(input))
    return { url: `file://${resolve2(input)}`, name: input.split("/").pop() ?? input, media: mediaOf(input) };
  const up = await toUrl(ctx.api, input, convId);
  if (!isUrl(input)) log(`Uploaded ${up.name}`);
  return up;
}
async function toRefs(ctx, convId, cards, inputs, dry = false) {
  const refs = [];
  for (const i of inputs) refs.push(await toRef(ctx, convId, cards, i, dry));
  return refs;
}
var timeoutOf = (a, fallbackSec) => (num(a, "timeout") ?? fallbackSec) * 1e3;
async function sendFor(ctx, kind, body, card) {
  const from = serverNow();
  const sent = { card: card.id, conv: String(body.convId), model: String(body.model), kind, from };
  noteSent({ ...sent, to: from, answer: "lost" });
  try {
    await send(ctx.api, kind, body);
    noteSent({ ...sent, to: serverNow(), answer: "taken" });
    return "taken";
  } catch (e) {
    const refused = e instanceof CliError && (e.status === void 0 || e.status < 500);
    noteSent({ ...sent, to: serverNow(), answer: refused ? "refused" : "lost" });
    if (!refused) return "lost";
    await failCard(ctx.api, { id: card.id, createdAt: card.createdAt, type: card.type }, card.data, e);
    throw e;
  }
}
async function sendAll(ctx, placed, request) {
  const lost = [];
  await Promise.all(
    placed.ids.map(async (id) => {
      const row = placed.rows.find((r) => r.id === id);
      const { kind, body } = request(id);
      try {
        const answer = await sendFor(ctx, kind, body, {
          id,
          createdAt: row.created_at,
          type: row.type,
          data: row.data ?? {}
        });
        if (answer === "lost") lost.push(id);
      } catch (e) {
        if (placed.ids.length === 1) throw e;
      }
    })
  );
  return lost;
}
async function chargedFor(ctx, convId, cards, team = false) {
  const generated = cards.filter((c) => c.kind === "image" || c.kind === "video" || c.kind === "text");
  if (!generated.length) return {};
  if (team)
    return {
      chargedCredits: null,
      chargedNote: "Unknown: on a team canvas the team's payer is charged, and only they see those records."
    };
  await sleep(1500);
  try {
    const charge = chargeOf(sentOf(generated.map((c) => c.id)), await usageOf(ctx.api, convId), generated.length);
    return "credits" in charge ? { chargedCredits: charge.credits } : { chargedCredits: null, chargedNote: `Unknown: ${charge.unknown}.` };
  } catch {
    return { chargedCredits: null, chargedNote: "Unknown: the canvas's charges couldn't be read." };
  }
}
async function finish(ctx, convId, results, extra = {}, opts = {}) {
  const failed = results.filter((r) => r.status === "failed");
  const running = results.filter((r) => r.status === "running");
  const removed = results.filter((r) => r.status === "removed");
  const lost = running.filter((r) => r.code === "SENT_UNKNOWN");
  const halted = extra.stopped;
  const charged = opts.charged && !running.length ? await chargedFor(ctx, convId, results, opts.team) : {};
  const stopped2 = failed.filter((r) => r.code === "NO_CREDITS" || r.code === "MODEL_LOCKED");
  const broken = failed.filter((r) => r.code !== "NO_CREDITS" && r.code !== "MODEL_LOCKED");
  const next = [
    ...stopped2.length ? [
      "Stop: not enough credits, or the plan doesn't include this model. Tell the user (https://flowith.io/pricing); don't retry or switch models unasked."
    ] : [],
    ...broken.length ? [
      `Failed: ${broken.map((r) => `${r.ref} (${r.error ?? r.code})`).join("; ")}. Transient failures: \`retry <ref>\` (a clip is retried in place); refusals: change the prompt or model.`
    ] : [],
    ...lost.length ? [
      `No answer came back for ${lost.map((r) => r.ref).join(" ")}: Flowith may have taken it. \`wait ${lost.map((r) => r.ref).join(" ")}\` (it finishes if it was taken). Don't send it again until \`spent\` shows it was never charged.`
    ] : [],
    ...running.length > lost.length ? [
      `Still generating: \`wait ${running.filter((r) => !lost.includes(r)).map((r) => r.ref).join(" ")}\` later.`
    ] : [],
    ...halted?.message ? [`Stopped before the rest: ${halted.message}`] : [],
    ...removed.length ? [`No longer on the canvas: ${removed.map((r) => r.ref).join(" ")}. Run \`look\` to see what is there now.`] : []
  ];
  out({
    canvas: convId,
    url: canvasUrl(ctx.site, convId),
    ...extra,
    ...charged,
    cards: results,
    ...next.length ? { next: next.join(" ") } : {}
  });
  if (failed.length || lost.length || halted || removed.length) process.exitCode = 1;
}
async function waitAndReport(ctx, a, convId, ids, fallbackSec, extra = {}, lostIds = [], charged = true) {
  const team = charged ? !!(await getCanvas(ctx.api, convId).catch(() => null))?.team_id : false;
  const taken2 = ids.filter((id) => !lostIds.includes(id));
  let last = -1;
  const waited = has(a, "no-wait") || !taken2.length ? cardsFrom(await fetchRowsById(ctx.api, taken2)).map(resultOf) : await waitFor(ctx.api, taken2, {
    timeoutMs: timeoutOf(a, fallbackSec),
    onTick: (done, total) => {
      if (done !== last) log(`${done}/${total} done`);
      last = done;
    }
  });
  const lost = lostIds.length ? cardsFrom(await fetchRowsById(ctx.api, lostIds)).map((c) => ({
    ...resultOf(c),
    ...c.status === "running" ? { code: "SENT_UNKNOWN" } : {}
  })) : [];
  const byId = new Map([...waited, ...lost].map((r) => [r.id, r]));
  await finish(
    ctx,
    convId,
    ids.map((id) => byId.get(id)).filter((r) => !!r),
    extra,
    { charged: charged && !has(a, "no-wait"), team }
  );
}
function anchorOf(a, cards, refs) {
  const near = flag(a, "near");
  if (near) return findCard(cards, near);
  return refs.find((r) => r.card)?.card;
}
function intoOf(a, cards) {
  const into = flag(a, "into");
  return into ? findCard(cards, into) : void 0;
}

// scripts/commands/canvases.ts
init_desk();
init_http();

// scripts/commands/hosted.ts
import { createHash as createHash4 } from "node:crypto";
import { mkdirSync as mkdirSync6, readFileSync as readFileSync7, statSync as statSync4, writeFileSync as writeFileSync6 } from "node:fs";
import { basename as basename2, join as join6, resolve as resolve3 } from "node:path";
init_desk();

// scripts/lib/folder.ts
init_desk();
init_http();
import { createHash as createHash3 } from "node:crypto";
import {
  existsSync as existsSync4,
  mkdirSync as mkdirSync5,
  readdirSync as readdirSync2,
  readFileSync as readFileSync6,
  renameSync as renameSync3,
  statSync as statSync3,
  unlinkSync as unlinkSync3,
  writeFileSync as writeFileSync5
} from "node:fs";
import { dirname as dirname2, join as join5, relative, sep } from "node:path";
var STATE_FILE = ".flowith-folder.json";
var CONFLICTS_DIR = ".flowith-conflicts";
var FLOWITH_DIR = ".flowith";
var SKIP_DIRS = /* @__PURE__ */ new Set(["node_modules", ".venv", ".git", "__pycache__", ".cache", FLOWITH_DIR]);
var SKIP_FILES = /* @__PURE__ */ new Set([".DS_Store", STATE_FILE]);
var SCRATCH = /^(?:\..*\.sw[a-p]|.*\.swp|4913|\.#.*|.*~|.*\.crdownload|.*\.part)$/;
var leftHere = (name) => SKIP_FILES.has(name) || name.endsWith(".flowith-tmp") || SCRATCH.test(name);
var SETTLE_MS = 300;
var FILES_MAX = 5e3;
var BYTES_MAX = 5e8;
var COMMIT_CHANGES_MAX = 1e3;
var FOLDER_REQUESTS_AT_ONCE = 6;
var PATH_MAX = 1024;
var sha256 = (bytes) => createHash3("sha256").update(bytes).digest("hex");
var gone = (e) => ["ENOENT", "ENOTDIR"].includes(String(e?.code));
function asSeen(file, seen) {
  const now = statSync3(file, { throwIfNoEntry: false });
  if (!now || !seen) return !now && !seen;
  return now.isFile() && now.size === seen.size && now.mtimeMs === seen.mtimeMs;
}
function folderPath(dir2, file) {
  const path = relative(dir2, file).split(sep).join("/");
  if (!path || path.length > PATH_MAX || path.includes("\0") || path.split("/").some((part) => !part || part === "." || part === ".."))
    return void 0;
  return path;
}
function readState(dir2) {
  const file = join5(dir2, STATE_FILE);
  if (!existsSync4(file)) return void 0;
  try {
    const state = JSON.parse(readFileSync6(file, "utf8"));
    return state?.v === 1 && typeof state.canvasId === "string" ? state : void 0;
  } catch {
    throw new CliError(
      `${file} isn't a canvas folder record. Move it away to start this directory afresh.`,
      "FOLDER_STATE_INVALID"
    );
  }
}
function writeState(dir2, state) {
  const file = join5(dir2, STATE_FILE);
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync5(temp, `${JSON.stringify(state, null, 1)}
`);
  renameSync3(temp, file);
}
function scanDirectory(dir2, known = {}) {
  const found = /* @__PURE__ */ new Map();
  let bytes = 0;
  const walk = (at) => {
    for (const entry of readdirSync2(at, { withFileTypes: true })) {
      const full = join5(at, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name) && !(at === dir2 && entry.name === CONFLICTS_DIR)) {
          try {
            walk(full);
          } catch (e) {
            if (!gone(e)) throw e;
          }
        }
        continue;
      }
      if (!entry.isFile() || leftHere(entry.name)) continue;
      const path = folderPath(dir2, full);
      if (!path) continue;
      let stat;
      let hash;
      try {
        stat = statSync3(full);
        const before = known[path];
        hash = before && before.size === stat.size && before.mtimeMs === stat.mtimeMs ? before.hash : sha256(readFileSync6(full));
      } catch (e) {
        if (gone(e)) continue;
        throw e;
      }
      found.set(path, { hash, size: stat.size, mtimeMs: stat.mtimeMs });
      bytes += stat.size;
      if (found.size > FILES_MAX || bytes > BYTES_MAX)
        throw new CliError(
          `The canvas folder holds at most ${FILES_MAX.toLocaleString("en")} files and ${BYTES_MAX / 1e6} MB; ${dir2} has more.`,
          "TOO_LARGE"
        );
    }
  };
  walk(dir2);
  return found;
}
function localChanges(state, scanned) {
  const changed = [];
  const deleted = [];
  for (const [path, file] of scanned)
    if (state.files[path]?.hash !== file.hash) changed.push({ path, hash: file.hash, size: file.size });
  for (const path of Object.keys(state.files)) if (!scanned.has(path)) deleted.push(path);
  return { changed, deleted };
}
var MARKER_LINE = /^(?:<{7}|={7}|>{7})(?:[ \t]|\r?$)/m;
function hasMarkers(file) {
  try {
    return MARKER_LINE.test(readFileSync6(file, "utf8"));
  } catch {
    return false;
  }
}
var fileOf2 = (dir2, path) => join5(dir2, ...path.split("/"));
function handBack(dir2, state, scanned = scanDirectory(dir2, state.files)) {
  const { changed, deleted } = localChanges(state, scanned);
  const waiting = changed.filter(({ path }) => state.held?.[path]?.markers && hasMarkers(fileOf2(dir2, path))).map(({ path }) => path);
  return { changed: changed.filter(({ path }) => !waiting.includes(path)), deleted, waiting };
}
function resolved(dir2, state, path, held) {
  if (held.yoursAt) return !existsSync4(fileOf2(dir2, held.yoursAt));
  const file = fileOf2(dir2, path);
  if (!existsSync4(file)) return !(path in state.files);
  return !hasMarkers(file) && sha256(readFileSync6(file)) === state.files[path]?.hash;
}
function heldReport(dir2, state) {
  return Object.entries(state.held ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([path, held]) => ({
    path,
    markers: Boolean(held.markers) && hasMarkers(fileOf2(dir2, path)),
    ...held.yoursAt ? { yoursAt: held.yoursAt } : {}
  }));
}
function dueHere(dir2, state) {
  const local = handBack(dir2, state);
  if (local.changed.length || local.deleted.length) return true;
  if (Object.keys(state.stale ?? {}).some((path) => !local.waiting.includes(path))) return true;
  return Object.entries(state.held ?? {}).some(([path, held]) => resolved(dir2, state, path, held));
}
var base = (canvasId) => `/canvas-folder/${encodeURIComponent(canvasId)}`;
async function folderHead(api, canvasId) {
  return (await worker(api, base(canvasId))).head;
}
async function folderFiles(api, canvasId, seq) {
  const listing = await worker(api, `${base(canvasId)}/files?seq=${seq}`);
  if (listing.truncated)
    throw new CliError(
      `Version ${seq} of the canvas folder has more files than this computer can take in one listing.`,
      "TOO_LARGE"
    );
  return listing.files;
}
async function folderFile(api, canvasId, seq, path) {
  const resp = await workerResponse(api, `${base(canvasId)}/file?seq=${seq}&path=${encodeURIComponent(path)}`, {
    timeoutMs: 3e5
  });
  return new Uint8Array(await resp.arrayBuffer());
}
async function layFlowith(api, dir2, canvasId) {
  let files;
  try {
    files = (await worker(api, `${base(canvasId)}/flowith`)).files ?? {};
  } catch {
    return [];
  }
  const laid = [];
  for (const [path, text] of Object.entries(files)) {
    const file = join5(dir2, ...path.split("/"));
    if (typeof text !== "string" || !path.startsWith(`${FLOWITH_DIR}/`) || folderPath(dir2, file) !== path) continue;
    const bytes = new TextEncoder().encode(text);
    if (existsSync4(file) && sha256(readFileSync6(file)) === sha256(bytes)) continue;
    writeWhole(file, bytes);
    laid.push(path);
  }
  return laid;
}
function writeWhole(file, bytes) {
  mkdirSync5(dirname2(file), { recursive: true });
  const temp = `${file}.flowith-tmp`;
  writeFileSync5(temp, bytes);
  const { mtimeMs } = statSync3(temp);
  renameSync3(temp, file);
  return mtimeMs;
}
async function pull(api, dir2, state, seq, start = state) {
  const pulled = { written: [], removed: [], kept: [] };
  const remote = seq === null ? [] : await folderFiles(api, state.canvasId, seq);
  const local = scanDirectory(dir2, state.files);
  const files = {};
  const stale = { ...state.stale };
  const unchangedHere = (path) => local.get(path)?.hash === state.files[path]?.hash && !(path in stale);
  const keep = (path) => {
    if (!state.held?.[path]) pulled.kept.push(path);
    if (!(path in stale)) stale[path] = start.stale?.[path] ?? start.seq;
    const before = start.files[path];
    if (before) files[path] = before;
    else delete files[path];
  };
  const toWrite = [];
  for (const file of remote) {
    files[file.path] = { hash: file.hash, size: file.size };
    const here = local.get(file.path);
    if (here?.hash === file.hash) {
      files[file.path] = here;
      delete stale[file.path];
      continue;
    }
    if (here && state.held?.[file.path]?.head === file.hash) {
      delete stale[file.path];
      continue;
    }
    if (here && !unchangedHere(file.path)) {
      keep(file.path);
      continue;
    }
    toWrite.push(file);
  }
  const downloaded = await eachAtMost(toWrite, FOLDER_REQUESTS_AT_ONCE, async (file) => {
    const bytes = await folderFile(api, state.canvasId, seq, file.path);
    if (sha256(bytes) !== file.hash)
      throw new CliError(
        `${file.path} arrived damaged; nothing was overwritten. Try again.`,
        "FOLDER_DOWNLOAD_DAMAGED"
      );
    return bytes;
  });
  toWrite.forEach((file, at) => {
    files[file.path] = {
      hash: file.hash,
      size: file.size,
      mtimeMs: writeWhole(fileOf2(dir2, file.path), downloaded[at])
    };
    delete stale[file.path];
    pulled.written.push(file.path);
  });
  const inVersion = new Set(remote.map((file) => file.path));
  for (const path of /* @__PURE__ */ new Set([...Object.keys(state.files), ...Object.keys(stale)])) {
    if (inVersion.has(path) || !local.has(path)) continue;
    if (!unchangedHere(path)) {
      keep(path);
      continue;
    }
    unlinkSync3(join5(dir2, ...path.split("/")));
    delete stale[path];
    pulled.removed.push(path);
  }
  for (const path of Object.keys(stale)) if (!local.has(path) && !(path in files)) delete stale[path];
  const next = { ...state, seq, files, syncedAt: (/* @__PURE__ */ new Date()).toISOString() };
  if (Object.keys(stale).length) next.stale = stale;
  else delete next.stale;
  return { state: next, pulled };
}
async function eachAtMost(items, limit, work) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const at = next++;
        results[at] = await work(items[at]);
      }
    })
  );
  return results;
}
async function settled(dir2, changed, scanned, looked) {
  const recent = changed.filter(({ path }) => looked - (scanned.get(path)?.mtimeMs ?? 0) < SETTLE_MS);
  if (!recent.length) return changed;
  await sleep(SETTLE_MS);
  const moving = new Set(
    recent.filter(({ path }) => !asSeen(fileOf2(dir2, path), scanned.get(path))).map(({ path }) => path)
  );
  return changed.filter(({ path }) => !moving.has(path));
}
function clashesOf(e) {
  if (!(e instanceof CliError) || e.status !== 409) return void 0;
  const body = obj(e.data);
  if (body?.error !== "clash" || !Array.isArray(body.clashes)) return void 0;
  return body.clashes.flatMap((item) => {
    const path = str(obj(item)?.path);
    if (!path) return [];
    const text = str(obj(item)?.text);
    return [{ path, head: str(obj(item)?.head) ?? null, ...text !== void 0 ? { text } : {} }];
  });
}
function conflictCopyPath(dir2, path) {
  const slash = path.lastIndexOf("/");
  const dot = path.lastIndexOf(".");
  const [stem, ext] = dot > slash + 1 ? [path.slice(0, dot), path.slice(dot)] : [path, ""];
  for (let n = 1; ; n++) {
    const copy = `${CONFLICTS_DIR}/${n > 1 ? `${stem} (${n})${ext}` : path}`;
    if (!existsSync4(fileOf2(dir2, copy))) return copy;
  }
}
async function push(api, dir2, state, opts) {
  const looked = Date.now();
  const scanned = scanDirectory(dir2, state.files);
  const { changed: all, deleted } = handBack(dir2, state, scanned);
  const changed = await settled(dir2, all, scanned, looked);
  if (!changed.length && !deleted.length) return null;
  const uploaded = {};
  await eachAtMost(changed, FOLDER_REQUESTS_AT_ONCE, async (file) => {
    const bytes = readFileSync6(fileOf2(dir2, file.path));
    const hash = sha256(bytes);
    file.hash = hash;
    file.size = bytes.byteLength;
    await worker(api, `${base(state.canvasId)}/blobs/${hash}`, {
      method: "PUT",
      body: new Uint8Array(bytes),
      timeoutMs: 3e5
    });
    uploaded[file.path] = { hash, size: bytes.byteLength };
  });
  for (const path of deleted) uploaded[path] = null;
  const byBase = /* @__PURE__ */ new Map();
  const add = (path, change) => {
    const from = state.stale && path in state.stale ? state.stale[path] : state.seq;
    byBase.set(from, [...byBase.get(from) ?? [], change]);
  };
  for (const { path, hash, size } of changed) add(path, { path, hash, size });
  for (const path of deleted) add(path, { path, delete: true });
  const pushed = { seq: state.seq, changed: 0, merged: false, conflicts: [], unchanged: true };
  const sent = {};
  const held = {};
  const hold = (clash) => {
    const file = fileOf2(dir2, clash.path);
    const now = existsSync4(file) ? sha256(readFileSync6(file)) : null;
    if (now !== (uploaded[clash.path]?.hash ?? null)) return;
    if (clash.text !== void 0) {
      writeWhole(file, new TextEncoder().encode(clash.text));
      held[clash.path] = { head: clash.head, markers: true };
      return;
    }
    if (now === null) return;
    const yoursAt = conflictCopyPath(dir2, clash.path);
    mkdirSync5(dirname2(fileOf2(dir2, yoursAt)), { recursive: true });
    renameSync3(file, fileOf2(dir2, yoursAt));
    held[clash.path] = { head: clash.head, yoursAt };
  };
  for (const [from, changes] of [...byBase].sort(([a], [b]) => (a ?? 0) - (b ?? 0))) {
    let on = from;
    for (let at = 0; at < changes.length; at += COMMIT_CHANGES_MAX) {
      let batch = changes.slice(at, at + COMMIT_CHANGES_MAX);
      while (batch.length) {
        let answer;
        try {
          answer = await worker(api, `${base(state.canvasId)}/commit`, {
            json: {
              base: on,
              agent: opts.agent,
              ...opts.message ? { message: opts.message.slice(0, 2e3) } : {},
              clash: "refuse",
              changes: batch
            },
            timeoutMs: 12e4
          });
        } catch (e) {
          const clashes = clashesOf(e);
          const clashed = new Set(clashes?.map(({ path }) => path));
          const rest2 = batch.filter(({ path }) => !clashed.has(path));
          if (!clashes || rest2.length === batch.length) throw e;
          for (const clash of clashes) if (batch.some(({ path }) => path === clash.path)) hold(clash);
          batch = rest2;
          continue;
        }
        on = answer.seq ?? on;
        pushed.seq = answer.seq ?? pushed.seq;
        pushed.merged ||= answer.merged;
        pushed.conflicts.push(...answer.conflicts);
        pushed.unchanged &&= Boolean(answer.unchanged);
        pushed.changed += batch.length;
        for (const { path } of batch) sent[path] = uploaded[path] ?? null;
        break;
      }
    }
  }
  return { pushed, sent, held };
}
async function putFile(api, canvasId, path, bytes, opts) {
  const hash = sha256(bytes);
  await worker(api, `${base(canvasId)}/blobs/${hash}`, { method: "PUT", body: bytes, timeoutMs: 3e5 });
  const head = await folderHead(api, canvasId);
  const answer = await worker(api, `${base(canvasId)}/commit`, {
    json: {
      base: head?.seq ?? null,
      agent: opts.agent,
      ...opts.message ? { message: opts.message.slice(0, 2e3) } : {},
      clash: "refuse",
      changes: [{ path, hash, size: bytes.byteLength }]
    },
    timeoutMs: 12e4
  });
  return answer.seq ?? null;
}
function folderAgent(name) {
  const fitted = name.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return /^[a-z0-9]/.test(fitted) ? fitted : "local";
}
function freshState(workerURL, canvasId) {
  return { v: 1, workerURL, canvasId, seq: null, files: {}, syncedAt: (/* @__PURE__ */ new Date()).toISOString() };
}
function isEmptyDirectory(dir2) {
  if (!existsSync4(dir2)) return true;
  return scanDirectory(dir2).size === 0;
}
async function syncRound(api, dir2, state, opts) {
  const handed = await push(api, dir2, state, opts);
  let after = state;
  if (handed) {
    const files = { ...state.files };
    const held2 = { ...state.held };
    for (const [path, known] of Object.entries(handed.sent)) {
      if (known) files[path] = known;
      else delete files[path];
      delete held2[path];
    }
    Object.assign(held2, handed.held);
    after = { ...state, files };
    delete after.stale;
    delete after.held;
    if (Object.keys(held2).length) after.held = held2;
  }
  const fastForward = handed && handed.pushed.seq !== null && !handed.pushed.merged && !handed.pushed.conflicts.length && !Object.keys(handed.held ?? {}).length && !state.stale && Object.keys(handed.sent).length === handed.pushed.changed;
  const pulled = fastForward ? {
    state: { ...after, seq: handed.pushed.seq, syncedAt: (/* @__PURE__ */ new Date()).toISOString() },
    pulled: { written: [], removed: [], kept: [] }
  } : await pull(api, dir2, after, (await folderHead(api, state.canvasId))?.seq ?? handed?.pushed.seq ?? null, state);
  const next = pulled.state;
  const held = Object.entries(next.held ?? {}).filter(([path, entry]) => !resolved(dir2, next, path, entry));
  delete next.held;
  if (held.length) next.held = Object.fromEntries(held);
  writeState(dir2, next);
  return {
    state: next,
    round: {
      base: state.seq,
      seq: next.seq,
      pushed: handed?.pushed ?? null,
      pulled: pulled.pulled,
      held: heldReport(dir2, next)
    }
  };
}

// scripts/lib/folder-cards.ts
init_http();
var base2 = (canvasId) => `/canvas-folder/${encodeURIComponent(canvasId)}`;
async function folderNow(api, canvasId) {
  const listing = await worker(
    api,
    `${base2(canvasId)}/files`
  );
  return { seq: listing.seq ?? null, files: listing.files ?? [] };
}
var nameOf = (path) => path.slice(path.lastIndexOf("/") + 1);
var stemOf = (name) => name.replace(/(\.(?:agent|slides|character|stage|chat)\.md|\.[^./]+)$/iu, "");
function foldersOf(now) {
  const dirs = /* @__PURE__ */ new Set();
  for (const file of now.files) {
    const parts = file.path.split("/");
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join("/"));
  }
  return [...dirs];
}
var listed = (paths) => `${paths.slice(0, 6).join(", ")}${paths.length > 6 ? `, and ${paths.length - 6} more` : ""}`;
function pathOf(now, name, opts = {}) {
  const q = name.trim().replace(/^\/+|\/+$/g, "");
  if (!q) throw new CliError("Name the card.", "INVALID_PARAM");
  const lower = q.toLowerCase();
  const folders = foldersOf(now);
  if (opts.folder) {
    const exact2 = folders.find((dir2) => dir2 === q) ?? folders.find((dir2) => dir2.toLowerCase() === lower);
    if (exact2) return exact2;
    const named3 = folders.filter((dir2) => nameOf(dir2).toLowerCase() === lower);
    if (named3.length === 1) return named3[0];
    if (named3.length > 1)
      throw new CliError(`"${name}" names several groups: ${listed(named3)}. Give its path.`, "AMBIGUOUS");
    throw new CliError(`No group "${name}" on this canvas. \`look\` lists its groups (folders).`, "NOT_FOUND");
  }
  const exact = now.files.find((file) => file.path === q) ?? now.files.find((f) => f.path.toLowerCase() === lower);
  if (exact) return exact.path;
  if (/^[0-9a-f-]{4,36}$/i.test(q)) {
    const byId = now.files.filter((file) => file.id?.toLowerCase().startsWith(lower));
    if (byId.length === 1) return byId[0].path;
    if (byId.length > 1)
      throw new CliError(
        `"${name}" fits several cards: ${listed(byId.map((f) => f.path))}. Give more of its id.`,
        "AMBIGUOUS"
      );
  }
  const named2 = now.files.filter((file) => {
    const own = nameOf(file.path).toLowerCase();
    return own === lower || stemOf(own) === lower;
  });
  if (named2.length === 1) return named2[0].path;
  if (named2.length > 1)
    throw new CliError(
      `"${name}" names several cards: ${listed(named2.map((f) => f.path))}. Give its path.`,
      "AMBIGUOUS"
    );
  throw new CliError(
    `No card "${name}" on this canvas. \`look\` lists its cards (\`look "words"\` finds them); name one by its path, ref or title.`,
    "NOT_FOUND"
  );
}
var join22 = (dir2, name) => dir2 ? `${dir2}/${name}` : name;
function taken(now, path) {
  const lower = path.toLowerCase();
  return now.files.some((file) => {
    const at = file.path.toLowerCase();
    return at === lower || at.startsWith(`${lower}/`) || lower.startsWith(`${at}/`);
  });
}
function nameFromTitle(title) {
  const name = title.replace(/[\r\n\t]+/g, " ").replace(/\//g, "／").split("\0").join("").trim().slice(0, 200);
  return !name || name === "." || name === ".." ? "Untitled" : name;
}
function moveInto(paths, folder) {
  const top = !folder || folder === "/";
  if (paths.length !== 1) return { from: paths, to: top ? "/" : folder };
  const name = nameOf(paths[0]);
  return { from: paths[0], to: top ? name : `${folder}/${name}` };
}
function freeName(now, dir2, name) {
  const own = nameFromTitle(name);
  const dot = own.lastIndexOf(".");
  const [stem, ext] = dot > 0 ? [own.slice(0, dot), own.slice(dot)] : [own, ""];
  for (let n = 1; ; n++) {
    const candidate = join22(dir2, n > 1 ? `${stem} (${n})${ext}` : own);
    if (!taken(now, candidate)) return candidate;
  }
}
function renamed(name, title) {
  const media = /\.(md|markdown|txt|png|jpe?g|webp|gif|avif|mp4|webm|mov|m4v|mp3|wav|m4a|ogg|aac|flac|opus|url)$/i;
  if (!media.test(name)) return nameFromTitle(title);
  const suffix = /^.+?(\.(?:agent|slides|character|stage|chat)\.md|\.[^.]+)$/u.exec(name)?.[1] ?? "";
  const stem = nameFromTitle(title);
  return stem.toLowerCase().endsWith(suffix.toLowerCase()) ? stem : `${stem}${suffix}`;
}

// scripts/commands/hosted.ts
init_http();

// scripts/lib/mcp.ts
init_http();
var MCP_PROTOCOL_VERSION = "2025-06-18";
async function answerOf(resp, id) {
  const type = resp.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const body = await resp.json().catch(() => void 0);
    return (Array.isArray(body) ? body : [body]).find((m) => m?.id === id);
  }
  if (!type.includes("text/event-stream") || !resp.body) return void 0;
  const reader = resp.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    for (; ; ) {
      const { done, value } = await reader.read();
      if (value) buffer += value;
      for (let end = buffer.search(/\r?\n\r?\n/); end >= 0; end = buffer.search(/\r?\n\r?\n/)) {
        const event = buffer.slice(0, end);
        buffer = buffer.slice(end).replace(/^\r?\n\r?\n/, "");
        const data = event.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).replace(/^ /, "")).join("\n");
        if (!data) continue;
        try {
          const message = JSON.parse(data);
          if (message.id === id && (message.result || message.error)) return message;
        } catch {
        }
      }
      if (done) return void 0;
    }
  } finally {
    reader.cancel().catch(() => void 0);
  }
}
var McpClient = class {
  sessionId;
  protocol = MCP_PROTOCOL_VERSION;
  nextId = 1;
  /** What the server tells every agent before anything else (its `instructions`). */
  instructions;
  api;
  url;
  client;
  constructor(api, url, client) {
    this.api = api;
    this.url = url;
    this.client = client;
  }
  headers() {
    return {
      Authorization: `Bearer ${this.api.accessToken}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": this.protocol,
      "x-flowith-mcp-client": this.client.agent,
      "x-flowith-plugin-version": this.client.version,
      "x-flowith-install-source": "cli",
      ...this.sessionId ? { "Mcp-Session-Id": this.sessionId } : {}
    };
  }
  async send(body, timeoutMs, renewed = false) {
    await this.api.recheck?.();
    const resp = await fetch(this.url, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs)
    }).catch((e) => {
      throw new CliError(
        e.name === "TimeoutError" ? `Flowith's tools didn't answer within ${Math.round(timeoutMs / 1e3)} s.` : `Couldn't reach Flowith's tools (${e.message}).`,
        e.name === "TimeoutError" ? "TIMEOUT" : "NETWORK"
      );
    });
    if (resp.status === 401 && !renewed && this.api.renew) {
      await this.api.renew();
      return this.send(body, timeoutMs, true);
    }
    if (resp.status === 401)
      throw new CliError("Flowith's tools refused this sign-in. Run `login` again.", "NOT_LOGGED_IN");
    if (resp.status === 404 && this.sessionId)
      throw new CliError("Flowith's tools ended this session. Run the command again.", "NETWORK");
    if (resp.status === 429) throw new CliError("Too many requests to Flowith's tools. Wait a minute.", "RATE_LIMITED");
    return resp;
  }
  async request(method, params, timeoutMs = 6e4) {
    const id = this.nextId++;
    const resp = await this.send({ jsonrpc: "2.0", id, method, params }, timeoutMs);
    if (!resp.ok && resp.status !== 202) {
      const text = await resp.text().catch(() => "");
      throw new CliError(
        `Flowith's tools answered ${resp.status} to ${method}${text ? `: ${text.slice(0, 300)}` : ""}.`,
        "NETWORK"
      );
    }
    const session = resp.headers.get("mcp-session-id");
    if (session) this.sessionId = session;
    const answer = await answerOf(resp, id);
    if (!answer) throw new CliError(`Flowith's tools gave no answer to ${method}.`, "NETWORK");
    if (answer.error)
      throw new CliError(
        answer.error.message || `Flowith's tools refused ${method}.`,
        "INVALID_PARAM",
        answer.error.data
      );
    return answer.result ?? {};
  }
  async notify(method) {
    const resp = await this.send({ jsonrpc: "2.0", method }, 2e4);
    await resp.body?.cancel().catch(() => void 0);
  }
  async initialize() {
    const result = await this.request("initialize", {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: this.client.name, version: this.client.version }
    });
    if (typeof result.protocolVersion === "string") this.protocol = result.protocolVersion;
    if (typeof result.instructions === "string") this.instructions = result.instructions;
    await this.notify("notifications/initialized");
  }
  async listTools() {
    const tools = [];
    let cursor;
    do {
      const page = await this.request("tools/list", cursor ? { cursor } : {});
      tools.push(...page.tools ?? []);
      cursor = typeof page.nextCursor === "string" && page.nextCursor ? page.nextCursor : void 0;
    } while (cursor);
    return tools;
  }
  /** One tool call; a long one (a clip's wait) answers within `timeoutMs`. */
  async callTool(name, args, timeoutMs = 15 * 6e4) {
    return await this.request("tools/call", { name, arguments: args }, timeoutMs);
  }
  /** Ends the session on the server (best effort: it also ends by itself). */
  async close() {
    if (!this.sessionId) return;
    await fetch(this.url, { method: "DELETE", headers: this.headers(), signal: AbortSignal.timeout(5e3) }).catch(
      () => void 0
    );
  }
};

// scripts/commands/hosted.ts
var READ_TOOLS = /* @__PURE__ */ new Set([
  "list_canvases",
  "list",
  "read",
  "view_canvas",
  "read_selection",
  "credits",
  "list_models",
  "quote_plan",
  "get_task"
]);
async function hosted(a, use) {
  const ctx = await context(a);
  const url = mcpUrlFor(ctx.site);
  if (!url)
    throw new CliError(
      `${ctx.site} has no hosted Flowith tools. Log in to flowith.io (\`login\`) or next-gen.flowith.io (\`login --site next-gen.flowith.io\`).`,
      "NOT_FOUND"
    );
  const agent = agentName(a);
  const client = new McpClient(ctx.api, url, { agent, name: agentDisplayName(agent), version: VERSION });
  await client.initialize();
  let listed3;
  const h = {
    ctx,
    instructions: client.instructions,
    call: async (name, args, timeoutMs) => {
      if (!READ_TOOLS.has(name)) guardWrite("CALL", name);
      return answerOf2(await client.callTool(name, args, timeoutMs));
    },
    tools: async () => {
      listed3 ??= await client.listTools();
      return listed3;
    }
  };
  try {
    return await use(h);
  } finally {
    await client.close();
  }
}
async function takes(h, tool, field2) {
  const found = (await h.tools()).find((t) => t.name === tool);
  if (!found || !field2) return !!found;
  const properties = found.inputSchema?.properties;
  return !!properties && field2 in properties;
}
function savePictures(result) {
  const pictures = (result.content ?? []).filter((c) => c.type === "image" && typeof c.data === "string");
  if (!pictures.length) return [];
  const dir2 = join6(home(), "tool-pictures", (/* @__PURE__ */ new Date()).toISOString().slice(0, 10));
  mkdirSync6(dir2, { recursive: true });
  const stamp = `${(/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-")}-${process.pid}-${Math.random().toString(36).slice(2, 6)}`;
  return pictures.map((picture, i) => {
    const ext = (picture.mimeType ?? "image/png").split("/")[1]?.replace("jpeg", "jpg") ?? "png";
    const file = join6(dir2, `${stamp}-${i + 1}.${ext}`);
    writeFileSync6(file, Buffer.from(picture.data, "base64"));
    return file;
  });
}
function answerOf2(result) {
  const texts = (result.content ?? []).filter((c) => c.type === "text" && typeof c.text === "string").map((c) => c.text);
  let answer = result.structuredContent;
  if (answer === void 0 && texts.length) {
    try {
      answer = JSON.parse(texts.join("\n"));
    } catch {
      try {
        answer = JSON.parse(texts[0]);
      } catch {
        answer = texts.join("\n");
      }
    }
  }
  const pictures = savePictures(result);
  return {
    answer: answer ?? null,
    ...result.isError ? { isError: true } : {},
    ...pictures.length ? { pictures } : {}
  };
}
async function callHosted(a, name, args) {
  return hosted(a, async (h) => {
    log(`Calling ${name}…`);
    const answer = await h.call(name, args);
    if (answer.isError) process.exitCode = 1;
    return answer;
  });
}
var statusOf = (answer) => {
  const status = answer && typeof answer === "object" ? answer.status : void 0;
  return typeof status === "string" ? status : void 0;
};
var messageOf = (answer) => {
  if (typeof answer === "string") return answer;
  const message = answer && typeof answer === "object" ? answer.message : void 0;
  return typeof message === "string" ? message : void 0;
};
var STOPPED = /* @__PURE__ */ new Set([
  "needs_budget",
  "over_budget",
  "needs_approval",
  "needs_top_up",
  "needs_canvas",
  "not_started",
  "not_open",
  "quoted",
  "failed",
  "cancelled",
  "refused"
]);
var GOING = /* @__PURE__ */ new Set(["generating", "running", "waiting", "importing", "queued"]);
var isGoing = (answer) => GOING.has(statusOf(answer) ?? "");
var stopped = (answer) => !!answer.isError || STOPPED.has(statusOf(answer.answer) ?? "");
function entryOf(answer) {
  const body = answer.answer;
  const fields = answer.isError ? { status: "refused", message: messageOf(body) ?? body } : body && typeof body === "object" && !Array.isArray(body) ? { ...body } : { answer: body };
  delete fields.canvasId;
  return { ...fields, ...answer.pictures ? { pictures: answer.pictures } : {} };
}
function report(answer, extra = {}) {
  if (typeof answer.answer === "string" && !answer.isError && !mode.json) {
    process.stdout.write(`${answer.answer}
${answer.pictures ? `
Pictures: ${answer.pictures.join(" ")}
` : ""}`);
    return;
  }
  out({ ...extra, ...entryOf(answer) });
  if (stopped(answer)) process.exitCode = 1;
}
var waitSeconds = (a, fallback) => num(a, "timeout") ?? fallback;
async function waitTask(h, taskId, seconds) {
  const until = Date.now() + seconds * 1e3;
  for (; ; ) {
    const left = Math.max(1, Math.round((until - Date.now()) / 1e3));
    const answer = await h.call("get_task", { taskId, waitSeconds: Math.min(50, left) }, 12e4);
    if (answer.isError || !isGoing(answer.answer) || Date.now() >= until) return answer;
  }
}
var budgetOf = (a) => flag(a, "budget") ? { budgetId: flag(a, "budget") } : {};
function canvasAt(h, id, title, created = false) {
  let listing;
  const unmade = created && mode.dryRun;
  const now = (fresh = false) => {
    if (fresh || !listing) listing = unmade ? Promise.resolve({ seq: null, files: [] }) : folderNow(h.ctx.api, id);
    return listing;
  };
  return {
    h,
    id,
    title,
    url: unmade ? "" : canvasUrl(h.ctx.site, id),
    ...created ? { created: true } : {},
    path: async (name) => unmade ? name : pathOf(await now(), name),
    folder: async (name) => unmade ? name : pathOf(await now(), name, { folder: true }),
    now
  };
}
async function canvasFor(h, a, create) {
  try {
    const c = await canvasOf(h.ctx, a);
    return canvasAt(h, c.id, c.title);
  } catch (e) {
    if (create === void 0 || !(e instanceof CliError && e.code === "NO_CANVAS")) throw e;
  }
  const title = create.trim().slice(0, 60) || "Untitled";
  if (mode.dryRun) return canvasAt(h, "(a new canvas)", title, true);
  const made = await h.call("create_canvas", { title });
  const id = made.answer?.canvasId;
  if (made.isError || typeof id !== "string")
    throw new CliError(messageOf(made.answer) ?? "Couldn't start a canvas.", "ERROR");
  h.ctx.session.canvas = id;
  saveSession(h.ctx.session);
  log(`New canvas "${title}": ${canvasUrl(h.ctx.site, id)}`);
  return canvasAt(h, id, title, true);
}
function titleFrom2(text, max = 40) {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length <= max) return line || "Untitled";
  const cut = line.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trim()}…`;
}
var MEDIA_EXT = /\.(png|jpe?g|webp|gif|avif|heic|bmp|mp4|mov|webm|m4v|mp3|wav|m4a|aac|flac|ogg)$/i;
var extOf2 = (name) => name.slice(name.lastIndexOf("."));
async function addFile(c, input, dir2 = "", title) {
  const now = await c.now();
  if (isUrl(input)) {
    const own2 = decodeURIComponent(input.split(/[?#]/)[0].split("/").pop() || "");
    if (!MEDIA_EXT.test(own2))
      throw new CliError(`${input}: name a picture, clip or sound by its file (…png, …mp4, …mp3).`, "INVALID_PARAM");
    const path2 = freeName(now, dir2, title ? `${title}${extOf2(own2)}` : own2);
    if (mode.dryRun) return path2;
    const answer = await c.h.call("write", { canvasId: c.id, path: path2, url: input, expect: "none" });
    if (answer.isError) throw new CliError(messageOf(answer.answer) ?? `Couldn't add ${input}.`, "ERROR");
    now.files.push({ path: path2, hash: "", size: 0 });
    log(`Added ${path2}`);
    return path2;
  }
  const file = resolve3(input);
  let size;
  try {
    size = statSync4(file).size;
  } catch {
    throw new CliError(`No such file: ${input}`, "INVALID_PARAM");
  }
  const own = basename2(file);
  if (!MEDIA_EXT.test(own)) throw new CliError(`${own}: add takes pictures, clips and sounds.`, "INVALID_PARAM");
  const path = freeName(now, dir2, title ? `${title}${extOf2(own)}` : own);
  if (mode.dryRun) return path;
  const bytes = readFileSync7(file);
  const sha2562 = createHash4("sha256").update(bytes).digest("hex");
  const asked = await c.h.call("write", {
    canvasId: c.id,
    path,
    upload: { fileName: own, contentType: mimeOf(own), sizeBytes: bytes.byteLength, sha256: sha2562 }
  });
  const ticket = asked.answer;
  if (asked.isError || !ticket?.uploadId || !ticket.uploadUrl)
    throw new CliError(messageOf(asked.answer) ?? `Couldn't upload ${own}.`, "ERROR");
  log(`Uploading ${own}…`);
  const put = await fetch(ticket.uploadUrl, {
    method: "PUT",
    headers: ticket.headers ?? { "Content-Type": mimeOf(own) },
    body: bytes,
    signal: AbortSignal.timeout(6e5)
  }).catch((e) => {
    throw new CliError(`The upload of ${own} didn't go through (${e.message}).`, "NETWORK");
  });
  if (!put.ok) throw new CliError(`The upload of ${own} was refused (HTTP ${put.status}).`, "NETWORK");
  const made = await c.h.call("write", { canvasId: c.id, path, uploadId: ticket.uploadId });
  if (made.isError) throw new CliError(messageOf(made.answer) ?? `Couldn't add ${own}.`, "ERROR");
  now.files.push({ path, hash: "", size });
  log(`Added ${path}`);
  return path;
}
var isFile = (input) => {
  try {
    return statSync4(resolve3(input)).isFile();
  } catch {
    return false;
  }
};
async function folderFileOf(c, input, agent) {
  if (!isFile(input)) return c.path(input);
  const file = resolve3(input);
  const path = freeName(await c.now(), "", basename2(file));
  if (mode.dryRun) return path;
  log(`Putting ${basename2(file)} in the canvas folder…`);
  await putFile(c.h.ctx.api, c.id, path, new Uint8Array(readFileSync7(file)), {
    agent: folderAgent(agent === "other" ? "local" : agent),
    message: `${basename2(file)}, for a tool to read`
  });
  await c.now(true);
  return path;
}
async function cardsOf(c, inputs) {
  const paths = [];
  for (const input of inputs)
    paths.push(
      isUrl(input) || MEDIA_EXT.test(input) && isFile(input) ? await addFile(c, input) : await c.path(input)
    );
  return paths;
}
var titleOf = (t) => {
  const title = t.title ?? (typeof t.annotations?.title === "string" ? t.annotations.title : void 0);
  if (title) return title;
  const first = (t.description ?? "").split(/(?<=[.!?])\s/)[0] ?? "";
  return first.length > 160 ? `${first.slice(0, 157)}…` : first;
};
async function cmdTools(a) {
  await hosted(a, async (h) => {
    const tools = await h.tools();
    const unknown = a.pos.filter((name) => !tools.some((t) => t.name === name));
    if (unknown.length)
      throw new CliError(
        `No tool named ${unknown.join(", ")}. Tools: ${tools.map((t) => t.name).join(", ")}.`,
        "NOT_FOUND"
      );
    const readOnly = (t) => t.annotations?.readOnlyHint ? { readOnly: true } : {};
    if (!a.pos.length) {
      out({
        instructions: h.instructions ?? null,
        call: "call <tool> '{\"arg\": …}' (or the JSON on stdin with `call <tool> -`)",
        input: "tools <name…> gives those tools whole: what each does and its input",
        tools: tools.map((t) => ({ name: t.name, title: titleOf(t), ...readOnly(t) }))
      });
      return;
    }
    out({
      call: "call <tool> '{\"arg\": …}' (or the JSON on stdin with `call <tool> -`)",
      tools: tools.filter((t) => a.pos.includes(t.name)).map((t) => ({
        name: t.name,
        description: t.description ?? "",
        input: t.inputSchema ?? {},
        ...readOnly(t)
      }))
    });
  });
}
async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}
async function argumentsOf(a) {
  const file = flag(a, "input-file");
  const raw = a.pos[1] === "-" ? await readStdin() : file ? readFileSync7(file, "utf8") : a.pos[1];
  if (raw === void 0 || raw.trim() === "") return {};
  try {
    const value = JSON.parse(raw);
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch {
  }
  throw new CliError(`The tool's arguments must be one JSON object, e.g. '{"canvasId": "…"}'.`, "INVALID_PARAM");
}
async function cmdCall(a) {
  const name = a.pos[0];
  if (!name) throw new CliError("Name the tool: `call <tool> '{…}'` (`tools` lists them).", "INVALID_PARAM");
  out({ tool: name, ...await callHosted(a, name, await argumentsOf(a)) });
}

// scripts/commands/canvases.ts
async function cmdCanvases(a) {
  await hosted(a, async (h) => {
    const query = a.pos.join(" ").trim();
    const answer = await h.call("list_canvases", { ...query ? { query } : {}, limit: num(a, "limit") ?? 20 });
    const list = answer.answer?.canvases;
    if (mode.json || answer.isError || !Array.isArray(list)) return report(answer, { tool: "list_canvases" });
    const active = h.ctx.session.canvas;
    for (const c of list)
      console.log(
        `${c.canvasId === active ? "*" : " "} ${(c.canvasId ?? "").slice(0, 8)}  ${(c.updatedAt ?? "").slice(0, 16).replace("T", " ")}  ${c.title ?? "(untitled)"}`
      );
    if (!list.length) console.log("No canvases.");
  });
}
function browserHandoff(url) {
  return { url, preferredMode: "codex-internal-browser" };
}
async function cmdNew(a) {
  const title = a.pos.join(" ").trim() || "Untitled";
  await hosted(a, async (h) => {
    const made = await h.call("create_canvas", { title });
    const id = made.answer?.canvasId;
    if (made.isError || typeof id !== "string") return report(made, { tool: "create_canvas" });
    h.ctx.session.canvas = id;
    saveSession(h.ctx.session);
    const url = canvasUrl(h.ctx.site, id);
    const result = { canvas: id, title: made.answer.title ?? title, url, active: true };
    if (has(a, "open")) {
      openUrl(url);
      return out(result);
    }
    out({ ...result, browserHandoff: browserHandoff(url) });
  });
}
async function cmdUse(a) {
  const ctx = await context(a);
  const ref = a.pos.join(" ").trim();
  if (!ref) throw new CliError("use <canvas id, prefix, title or URL>", "INVALID_PARAM");
  const c = await resolveCanvas(ctx.api, ctx.userId, ref, ctx.site);
  ctx.session.canvas = c.id;
  saveSession(ctx.session);
  out({ canvas: c.id, title: c.title, url: canvasUrl(ctx.site, c.id), active: true });
}
async function cmdOpen(a) {
  const ctx = await context(a);
  const c = await canvasOf(ctx, a);
  const url = canvasUrl(ctx.site, c.id);
  if (has(a, "handoff")) return out({ canvas: c.id, title: c.title, url, browserHandoff: browserHandoff(url) });
  openUrl(url);
  out({ opened: url });
}

// scripts/commands/making.ts
import { existsSync as existsSync5 } from "node:fs";
init_desk();
init_http();

// scripts/commands/draft.ts
init_desk();
init_http();
init_write();
function requestTemplate(body) {
  const { nodeId: _n, convId: _c, parentNodeId: _p, position: _pos, ...rest2 } = body;
  return rest2;
}
async function prepare(a, firstPrompt) {
  const ctx = await context(a);
  const canvas = await canvasOf(ctx, a, { create: titleFrom(firstPrompt, 24) });
  const [cards, catalog] = await Promise.all([
    canvas.created && mode.dryRun ? [] : readCanvas(ctx.api, canvas.id),
    catalogOf(ctx)
  ]);
  return { ctx, canvas, cards, catalog };
}
var UNPRICED = "Unknown until it is made (it depends on a source clip's length the CLI can't read, or on what the provider measures). Ask the user before running it.";
async function cmdVideoOnPage(a) {
  let prompt = a.pos.join(" ").trim();
  const extend = flag(a, "extend");
  const editVideo = flag(a, "edit-video");
  const operation = extend ? "extend" : editVideo ? "edit" : void 0;
  if (!prompt && !operation && !flag(a, "first") && !flag(a, "from"))
    throw new CliError('video "prompt" [--first card|file] [--ref …]', "INVALID_PARAM");
  if (operation === "edit" && !prompt)
    throw new CliError('video --edit-video <clip> "what to change"', "INVALID_PARAM");
  const { ctx, canvas, cards, catalog } = await prepare(a, prompt || "Video");
  const clip = operation ? await toRef(ctx, canvas.id, cards, extend ?? editVideo, mode.dryRun) : void 0;
  if (clip && clip.media !== "video") throw new CliError("--extend / --edit-video take a clip.", "INVALID_PARAM");
  const own = clip?.card?.model && /^(seedance-2\.|gemini-omni)/.test(clip.card.model) ? clip.card.model : void 0;
  const { id: modelId, model } = resolveModel(catalog, "video", flag(a, "model") ?? own);
  let opRefs = [];
  let omniOperation;
  if (operation && clip) {
    if (modelId.startsWith("gemini-omni")) {
      omniOperation = operation;
      opRefs = [clip];
      if (!prompt) prompt = "Continue the shot naturally: same subject, light, camera and sound.";
    } else if (/^seedance-2\./.test(modelId)) {
      const zh = hasHan(prompt) || !prompt;
      const seconds = flag(a, "duration") ?? "5";
      const sound = zh ? "声音：现场同期收音，纪录片质感，只有画面里人物的说话声和这个地方的自然声，不要背景音乐。" : "Sound design: raw location recording, documentary style — only the voices of the people on screen and the natural sounds of the place; the scene is otherwise silent.";
      prompt = operation === "extend" ? zh ? `把@video1作为同一个连续镜头延长 ${seconds} 秒，从它的最后一帧直接接着拍，主体、光线和机位都不变。${prompt || "动作自然地继续下去。"}
${sound}` : `Extend @video1 as the same continuous shot for ${seconds} seconds, continuing straight from its last frame with the same subject, light and camera. ${prompt}
${sound}` : zh ? `修改@video1：${prompt.replace(/[。.！!？?\s]+$/u, "")}。@video1里其他的一切保持不变。` : `Edit @video1: ${prompt}. Keep everything else in @video1 the same.`;
      opRefs = [clip];
    } else
      throw new CliError("Extending or editing a clip works with Seedance 2.x or Gemini Omni models.", "INVALID_PARAM");
  }
  const firstIn = flag(a, "first") ?? flag(a, "from");
  const first = firstIn ? await toRef(ctx, canvas.id, cards, firstIn, mode.dryRun) : void 0;
  const last = flag(a, "last") ? await toRef(ctx, canvas.id, cards, flag(a, "last"), mode.dryRun) : void 0;
  const refs = [...opRefs, ...await toRefs(ctx, canvas.id, cards, flags(a, "ref"), mode.dryRun)];
  const job = {
    prompt,
    modelId,
    model,
    ratio: flag(a, "ratio") ?? (clip?.card?.ratio && model.supportedAspectRatios?.includes(clip.card.ratio) ? clip.card.ratio : void 0),
    duration: flag(a, "duration"),
    resolution: flag(a, "resolution"),
    audio: has(a, "no-audio") ? false : has(a, "audio") ? true : void 0,
    draft: has(a, "draft"),
    first,
    last,
    refs,
    operation: omniOperation
  };
  const anchor = anchorOf(a, cards, [...first ? [first] : [], ...refs]);
  const preview = videoRequest(job, "00000000-0000-0000-0000-000000000000", canvas.id, canvas.id, { x: 0, y: 0 });
  const clips = [...first ? [first] : [], ...last ? [last] : [], ...refs].filter((r) => r.media === "video");
  const clipSeconds = clips.map((r) => Number(r.card?.data?.duration));
  const sources = clips.length ? {
    count: clips.length,
    seconds: clipSeconds.every((n) => n > 0) ? clipSeconds.reduce((x, y) => x + y, 0) : void 0
  } : void 0;
  const credits = await videoPrice(ctx.api, canvas.created ? void 0 : canvas.id, preview.body, sources);
  if (has(a, "dry-run"))
    return out({
      model: modelId,
      estimatedCredits: credits ?? null,
      ...credits === void 0 ? { estimateNote: UNPRICED } : {},
      request: preview.body
    });
  const title = flag(a, "title") ?? (clip?.card && operation ? `${clip.card.title ?? "Clip"} · ${operation === "extend" ? "extended" : "edited"}` : titleFrom(a.pos.join(" ").trim() || "Video"));
  const ratio = preview.params.aspect_ratio && !["adaptive", "auto"].includes(preview.params.aspect_ratio) ? preview.params.aspect_ratio : "16:9";
  const placed = await placeCards(
    ctx.api,
    canvas.id,
    cards,
    // Named, or the worker names a finished clip by its prompt's first five characters.
    [
      {
        kind: "video",
        size: cardSize("video", ratio),
        data: {
          ...videoCardData(job, title, preview.params, preview.audio),
          customTitle: title,
          agentRequest: { kind: "video", body: requestTemplate(preview.body) }
        }
      }
    ],
    { anchor, group: flag(a, "group"), into: intoOf(a, cards) }
  );
  const id = placed.ids[0];
  const row = placed.rows.find((r) => r.id === id);
  log(
    `Placed video card ${id.slice(0, 8)} (${modelId}, ${preview.params.duration ?? "?"} s, ~${credits ?? "?"} credits); generating…`
  );
  const lost = await sendAll(ctx, placed, () => ({
    kind: "video",
    body: videoRequest(job, id, canvas.id, row.p_id ?? canvas.id, row.position ?? { x: 0, y: 0 }).body
  }));
  await waitAndReport(
    ctx,
    a,
    canvas.id,
    [id],
    900,
    { model: modelId, estimatedCredits: credits ?? null, ...credits === void 0 ? { estimateNote: UNPRICED } : {} },
    lost
  );
}

// scripts/commands/making.ts
var defined = (fields) => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== void 0 && value !== ""));
function unitsOf(answer) {
  const body = answer.answer;
  if (!answer.isError && Array.isArray(body?.tasks))
    return body.tasks.map((task) => ({ answer: { status: body.status, ...task } }));
  return [answer];
}
var taskIdOf = (answer) => {
  const id = answer.answer?.taskId;
  return typeof id === "string" ? id : void 0;
};
var cardRefOf = (answer) => {
  const card = answer.answer?.card;
  return typeof card === "string" ? card : void 0;
};
async function runCalls(a, c, calls, seconds) {
  const tool = [...new Set(calls.map((call) => call.tool))].join(", ");
  if (mode.dryRun) {
    const steps = calls.flatMap((call) => call.step ? [call.step] : []);
    const quote = steps.length && !c.created ? await c.h.call("quote_plan", { canvasId: c.id, steps }) : void 0;
    return out({
      dryRun: true,
      canvas: c.created ? null : c.id,
      calls: calls.map((call) => ({ tool: call.tool, args: { canvasId: c.created ? "(new)" : c.id, ...call.args } })),
      ...quote ? { quote: entryOf(quote) } : {},
      note: steps.length ? "Nothing was made or charged." : "Nothing was made or charged. This tool's price is given when it runs (within the user's ask-above limit it runs at once; above it, it answers needs_budget with the price)."
    });
  }
  let units = [];
  for (const call of calls) {
    log(`Calling ${call.tool}…`);
    const answer = await c.h.call(call.tool, { canvasId: c.id, ...call.args, ...budgetOf(a) });
    units.push(...unitsOf(answer));
    if (stopped(answer)) break;
  }
  if (!has(a, "no-wait")) {
    const going = units.filter((unit) => isGoing(unit.answer) && taskIdOf(unit));
    if (going.length) log(`Waiting for ${going.length > 1 ? `${going.length} results` : "it"}…`);
    units = await Promise.all(
      units.map(async (unit) => {
        const taskId = taskIdOf(unit);
        if (!taskId || !isGoing(unit.answer)) return unit;
        const waited = await waitTask(c.h, taskId, waitSeconds(a, seconds));
        const { next: _next, ...started } = unit.answer;
        return {
          ...waited,
          answer: waited.isError ? waited.answer : { ...started, ...waited.answer }
        };
      })
    );
  }
  const group = await groupResults(a, c, units);
  const still = units.filter((unit) => isGoing(unit.answer)).map(taskIdOf).filter(Boolean);
  out({
    canvas: c.id,
    url: c.url,
    tool,
    cards: units.map(entryOf),
    ...group,
    ...still.length ? { next: `Still going: \`wait ${still.join(" ")}\` (or call get_task) later.` } : {}
  });
  if (units.some(stopped)) process.exitCode = 1;
}
async function groupResults(a, c, units) {
  const named2 = flag(a, "group");
  const into = flag(a, "into");
  if (!named2 && !into) return {};
  const refs = units.filter((unit) => !stopped(unit)).flatMap((unit) => cardRefOf(unit) ?? []);
  if (!refs.length) return {};
  await c.now(true);
  const paths = await Promise.all(refs.map((ref) => c.path(ref).catch(() => void 0)));
  const from = [...new Set(paths.filter((path) => !!path))];
  if (!from.length)
    return { group: null, groupNote: "The results aren't in the canvas folder yet: `group` them later." };
  const to = into ? await c.folder(into) : nameFromTitle(named2);
  const moved = await c.h.call("move", { canvasId: c.id, ...moveInto(from, to) });
  if (moved.isError) process.exitCode = 1;
  return { group: to, grouped: entryOf(moved) };
}
var pictureOptions = (a) => defined({ aspectRatio: flag(a, "ratio"), resolution: flag(a, "size"), quality: flag(a, "quality") });
function titleOf2(a, prompt, index, count, model) {
  const title = flag(a, "title");
  if (!title) return titleFrom2(prompt);
  if (model) return `${title} · ${model}`;
  return count > 1 ? `${title} ${index + 1}` : title;
}
async function cmdImage(a) {
  const prompts = a.pos.map((p) => p.trim()).filter(Boolean);
  if (!prompts.length) throw new CliError('image "prompt" ["prompt" …]', "INVALID_PARAM");
  await hosted(a, async (h) => {
    const c = await canvasFor(h, a, titleFrom2(prompts[0], 24));
    const refs = await cardsOf(c, flags(a, "ref"));
    const extras = await pictureExtras(a, c, refs.length ? "edit_image" : "generate_image");
    const near = flag(a, "near") ? await c.path(flag(a, "near")) : void 0;
    await runCalls(a, c, pictureCalls(a, prompts, refs, extras, near), extras.outputFormat === "svg" ? 600 : 300);
  });
}
async function pictureExtras(a, c, tool) {
  const background = has(a, "transparent") ? "transparent" : flag(a, "background");
  if (background && !BACKGROUNDS.includes(background))
    throw new CliError(`--background takes ${BACKGROUNDS.join(", ")}.`, "INVALID_PARAM");
  const mask = flag(a, "mask");
  if (mask && !isUrl(mask) && existsSync5(mask) && !/\.png$/i.test(mask))
    throw new CliError(
      "--mask takes a PNG: white where the picture may change, black where it stays.",
      "INVALID_PARAM"
    );
  const others = ["format", "web-search", "video", "pdf", "mask"].filter((name) => has(a, name));
  if (has(a, "transparent") && !await takes(c.h, tool, "background")) {
    if (others.length)
      throw new CliError(
        `This Flowith's ${tool} takes no background yet, so --transparent can't go with ${others.map((name) => `--${name}`).join(", ")} here.`,
        "UNSUPPORTED"
      );
    return { oldTransparent: true };
  }
  return defined({
    outputFormat: flag(a, "format")?.toLowerCase(),
    background,
    webSearch: has(a, "web-search") || void 0,
    videoContext: flag(a, "video") ? (await cardsOf(c, [flag(a, "video")]))[0] : void 0,
    pdfContext: flag(a, "pdf") ? await folderFileOf(c, flag(a, "pdf"), agentName(a)) : void 0,
    mask: mask ? (await cardsOf(c, [mask]))[0] : void 0
  });
}
var BACKGROUNDS = ["auto", "transparent", "opaque"];
function pictureCalls(a, prompts, sources, extras, near, keepFraming = false) {
  const models = flags(a, "model");
  const n = Math.max(1, Math.min(8, num(a, "n") ?? 1));
  const jobs = prompts.flatMap(
    (prompt) => (models.length ? models : [void 0]).flatMap((model) => Array.from({ length: n }, () => ({ prompt, model })))
  );
  const { oldTransparent, ...inputs } = extras;
  return jobs.map(({ prompt, model }, i) => {
    const title = titleOf2(a, prompt, i, jobs.length, models.length > 1 ? model : void 0);
    const step = defined({
      kind: "image",
      label: title,
      model,
      prompt,
      ...pictureOptions(a),
      references: sources.length || void 0
    });
    if (oldTransparent)
      return {
        tool: "make_transparent_image",
        args: defined({
          prompt,
          title,
          aspectRatio: flag(a, "ratio"),
          referenceNodeIds: sources.length ? sources : void 0
        })
      };
    const options = pictureOptions(a);
    if (keepFraming && !flag(a, "ratio")) delete options.aspectRatio;
    return {
      tool: sources.length ? "edit_image" : "generate_image",
      args: defined({ title, prompt, model, ...options, ...inputs, ...sources.length ? { sources } : {}, near }),
      step
    };
  });
}
async function cmdEdit(a) {
  const [card, ...changes] = a.pos;
  if (!card || !changes.some((p) => p.trim())) throw new CliError('edit <card> "what to change"', "INVALID_PARAM");
  await hosted(a, async (h) => {
    const c = await canvasFor(h, a);
    const source = await c.path(card);
    const refs = await cardsOf(c, flags(a, "ref"));
    const prompts = changes.map((p) => p.trim()).filter(Boolean);
    const extras = await pictureExtras(a, c, "edit_image");
    await runCalls(
      a,
      c,
      pictureCalls(a, prompts, [source, ...refs], extras, void 0, true),
      extras.outputFormat === "svg" ? 600 : 300
    );
  });
}
var hasHan2 = (text) => new RegExp("\\p{Script=Han}", "u").test(text);
function clipOperationPrompt(operation, prompt, seconds) {
  const zh = hasHan2(prompt) || !prompt;
  const sound = zh ? "声音：现场同期收音，纪录片质感，只有画面里人物的说话声和这个地方的自然声，不要背景音乐。" : "Sound design: raw location recording, documentary style — only the voices of the people on screen and the natural sounds of the place; the scene is otherwise silent.";
  if (operation === "extend")
    return zh ? `把@video1作为同一个连续镜头延长 ${seconds} 秒，从它的最后一帧直接接着拍，主体、光线和机位都不变。${prompt || "动作自然地继续下去。"}
${sound}` : `Extend @video1 as the same continuous shot for ${seconds} seconds, continuing straight from its last frame with the same subject, light and camera. ${prompt}
${sound}`;
  return zh ? `修改@video1：${prompt.replace(/[。.！!？?\s]+$/u, "")}。@video1里其他的一切保持不变。` : `Edit @video1: ${prompt}. Keep everything else in @video1 the same.`;
}
async function cmdVideo(a) {
  const prompt = a.pos.join(" ").trim();
  const clip = flag(a, "extend") ?? flag(a, "edit-video");
  const operation = flag(a, "extend") ? "extend" : flag(a, "edit-video") ? "edit" : void 0;
  const firstIn = flag(a, "first") ?? flag(a, "from");
  if (!prompt && !operation && !firstIn)
    throw new CliError('video "prompt" [--first card|file] [--ref …]', "INVALID_PARAM");
  if (operation === "edit" && !prompt)
    throw new CliError('video --edit-video <clip> "what to change"', "INVALID_PARAM");
  const model = flag(a, "model") ?? (operation ? "seedance-2.5" : void 0);
  if (operation && model && /^gemini-omni/i.test(model)) return cmdVideoOnPage(a);
  const onPage = await hosted(a, async (h) => {
    if (has(a, "draft") && !await takes(h, "generate_video", "draft")) return true;
    const c = await canvasFor(h, a, titleFrom2(prompt || "Video", 24));
    const [first] = firstIn ? await cardsOf(c, [firstIn]) : [];
    const [last] = flag(a, "last") ? await cardsOf(c, [flag(a, "last")]) : [];
    const [source] = clip ? await cardsOf(c, [clip]) : [];
    const refs = [...source ? [source] : [], ...await cardsOf(c, flags(a, "ref"))];
    const seconds = num(a, "duration");
    const audio = has(a, "no-audio") ? false : has(a, "audio") ? true : void 0;
    const words = operation ? clipOperationPrompt(operation, prompt, String(seconds ?? 5)) : prompt;
    const title = flag(a, "title") ?? (operation && source ? `${source.slice(source.lastIndexOf("/") + 1).replace(/\.[^.]+$/, "")} · ${operation === "extend" ? "extended" : "edited"}` : titleFrom2(prompt || "Video"));
    const args = defined({
      title,
      prompt: words || "Bring this picture to life.",
      model,
      startFrame: first,
      endFrame: last,
      references: refs.length ? refs : void 0,
      aspectRatio: flag(a, "ratio"),
      durationSeconds: seconds ?? (operation === "extend" ? 5 : void 0),
      resolution: flag(a, "resolution"),
      generateAudio: audio,
      draft: has(a, "draft") || void 0,
      near: flag(a, "near") ? await c.path(flag(a, "near")) : void 0
    });
    const step = defined({
      kind: "video",
      label: title,
      model,
      prompt: words,
      aspectRatio: flag(a, "ratio"),
      resolution: has(a, "draft") ? "480p" : flag(a, "resolution"),
      durationSeconds: args.durationSeconds,
      generateAudio: audio,
      startFrame: first ? true : void 0,
      endFrame: last ? true : void 0,
      references: refs.length || void 0
    });
    await runCalls(a, c, [{ tool: "generate_video", args, step }], 900);
    return false;
  });
  if (onPage) return cmdVideoOnPage(a);
}
async function cmdText(a) {
  const words = a.pos.join(" ").trim();
  if (!words) throw new CliError('text "prompt" [--model a,b] [--ref card]', "INVALID_PARAM");
  const prompt = flag(a, "system") ? `${flag(a, "system")}

${words}` : words;
  await hosted(a, async (h) => {
    const c = await canvasFor(h, a, titleFrom2(words, 24));
    const refs = await cardsOf(c, flags(a, "ref"));
    const models = flags(a, "model");
    await runCalls(
      a,
      c,
      [
        {
          tool: "generate_text",
          args: defined({
            prompt,
            title: flag(a, "title"),
            models: models.length ? models : void 0,
            references: refs.length ? refs : void 0
          })
        }
      ],
      600
    );
  });
}
async function cmdSound(a, kind) {
  const words = a.pos.join(" ").trim();
  if (!words)
    throw new CliError(
      kind === "voiceover" ? 'speech "words to say" [--for clip] [--voice <sound card>]' : 'music "style / mood" [--for clip]',
      "INVALID_PARAM"
    );
  const quoted = /["“”「」『』]/u.test(words) ? words : `“${words}”`;
  const prompt = kind === "voiceover" ? quoted : [
    words,
    flag(a, "lyrics") ? `Lyrics:
“${flag(a, "lyrics")}”` : void 0,
    has(a, "instrumental") || !flag(a, "lyrics") && !has(a, "vocals") ? "Instrumental, no vocals." : void 0
  ].filter(Boolean).join("\n");
  await hosted(a, async (h) => {
    const c = await canvasFor(h, a, titleFrom2(words, 24));
    const [video] = flag(a, "for") ? await cardsOf(c, [flag(a, "for")]) : [];
    const voices = flag(a, "voice") ? await cardsOf(c, flags(a, "voice")) : [];
    const title = flag(a, "title") ?? (kind === "voiceover" ? `Voice · ${titleFrom2(words, 24)}` : titleFrom2(words));
    const args = defined({
      title,
      prompt,
      kind,
      durationSeconds: num(a, "duration"),
      video,
      voices: voices.length ? voices : void 0
    });
    const step = defined({ kind: "audio", label: title, prompt, audioKind: kind, durationSeconds: num(a, "duration") });
    await runCalls(a, c, [{ tool: "generate_audio", args, step }], 600);
  });
}
async function cmdUpscale(a) {
  await hosted(a, async (h) => {
    const c = await canvasFor(h, a);
    const card = await sourceCard(c, a.pos[0]);
    const to = flag(a, "to")?.toUpperCase();
    const model = flag(a, "model");
    if (card.kind === "video") {
      if (model)
        throw new CliError("--model picks a picture upscaler; a clip's upscale is the canvas's own.", "INVALID_PARAM");
      if (to && to !== "2K" && to !== "4K") throw new CliError("--to takes 2k or 4k for a clip.", "INVALID_PARAM");
      return runCalls(
        a,
        c,
        [{ tool: "card_tool", args: defined({ nodeId: card.path, tool: "upscale-video", resolution: to }) }],
        1200
      );
    }
    const times = to ? /^(\d+(?:\.\d+)?)X$/.exec(to)?.[1] : void 0;
    const size = to && /^\d+K$/.test(to) ? to : void 0;
    if (to && !times && !size)
      throw new CliError("--to takes a size such as 4k, or a scale such as 2x.", "INVALID_PARAM");
    const scale = times ? Number(times) : size && !model ? { "2K": 2, "4K": 4 }[size] : void 0;
    if (size && !model && scale === void 0)
      throw new CliError(
        `--to ${flag(a, "to")} needs an upscale --model that makes it (list_models lists them).`,
        "INVALID_PARAM"
      );
    await runCalls(
      a,
      c,
      [
        {
          tool: "upscale_image",
          args: defined({ source: card.path, model, scale, tier: model ? size?.toLowerCase() : void 0 }),
          step: { kind: "upscale", label: "upscale" }
        }
      ],
      600
    );
  });
}
async function cmdCutout(a) {
  const things = a.pos.slice(1).map((p) => p.trim()).filter(Boolean);
  if (things.length > 4) throw new CliError("cutout takes up to 4 things at a time.", "INVALID_PARAM");
  await hosted(a, async (h) => {
    const c = await canvasFor(h, a);
    const card = await sourceCard(c, a.pos[0]);
    const args = things.length ? { nodeId: card.path, tool: "segment", objects: things } : { nodeId: card.path, tool: "remove-background" };
    await runCalls(a, c, [{ tool: "card_tool", args }], 600);
  });
}
async function cmdExpand(a) {
  const ratio = flag(a, "ratio") ?? a.pos[1];
  if (!ratio) throw new CliError("expand <card> --ratio 16:9", "INVALID_PARAM");
  await hosted(a, async (h) => {
    const c = await canvasFor(h, a);
    const card = await sourceCard(c, a.pos[0]);
    await runCalls(a, c, [{ tool: "card_tool", args: { nodeId: card.path, tool: "expand", aspectRatio: ratio } }], 600);
  });
}
async function sourceCard(c, name) {
  if (!name) throw new CliError("Name the card.", "INVALID_PARAM");
  const path = await c.path(name);
  const now = await c.now();
  const id = now.files.find((file) => file.path === path)?.id;
  const cards = await readCanvas(c.h.ctx.api, c.id);
  const card = id ? cards.find((x) => x.id === id) : void 0;
  const kind = card?.kind ?? (/\.(mp4|mov|webm|m4v)$/i.test(path) ? "video" : /\.(png|jpe?g|webp|gif|avif)$/i.test(path) ? "image" : "file");
  return { path, kind, card, cards };
}
async function sourcesOf(c, card, cards) {
  const ids = [...card.madeFrom ?? [], ...card.references ?? []];
  const paths = [];
  for (const id of [...new Set(ids)]) {
    const ref = cards.find((x) => x.id === id)?.ref ?? id.slice(0, 8);
    const path = await c.path(ref).catch(() => void 0);
    if (path) paths.push(path);
  }
  return paths;
}
async function againCalls(a, c, src, n) {
  const card = src.card;
  if (!card?.prompt) throw new CliError(`${src.path} has no prompt to make again.`, "INVALID_PARAM");
  const model = flag(a, "model") ?? card.model;
  const sources = await sourcesOf(c, card, src.cards);
  const title = flag(a, "title") ?? card.title ?? titleFrom2(card.prompt);
  if (card.kind === "text")
    return Array.from({ length: n }, () => ({
      tool: "generate_text",
      args: defined({
        prompt: card.prompt,
        title,
        models: model ? [model] : void 0,
        references: sources.length ? sources : void 0
      })
    }));
  if (card.kind === "image")
    return Array.from({ length: n }, () => ({
      tool: sources.length ? "edit_image" : "generate_image",
      args: defined({
        title,
        prompt: card.prompt,
        model,
        aspectRatio: flag(a, "ratio") ?? card.ratio,
        ...sources.length ? { sources } : {},
        near: src.path
      }),
      step: defined({
        kind: "image",
        label: title,
        model,
        prompt: card.prompt,
        aspectRatio: flag(a, "ratio") ?? card.ratio,
        references: sources.length || void 0
      })
    }));
  if (card.kind === "video") {
    const first = card.data.baseImageNodeId ? src.cards.find((x) => x.id === card.data.baseImageNodeId) : void 0;
    const startFrame = first ? await c.path(first.ref).catch(() => void 0) : void 0;
    const references = sources.filter((path) => path !== startFrame);
    return Array.from({ length: n }, () => ({
      tool: "generate_video",
      args: defined({
        title,
        prompt: card.prompt,
        model,
        startFrame,
        references: !startFrame && references.length ? references : void 0,
        aspectRatio: flag(a, "ratio") ?? card.ratio,
        near: src.path
      }),
      step: defined({
        kind: "video",
        label: title,
        model,
        prompt: card.prompt,
        startFrame: startFrame ? true : void 0
      })
    }));
  }
  throw new CliError(
    `${src.path} is a ${src.kind} card: vary and retry take a picture, clip or text card.`,
    "INVALID_PARAM"
  );
}
async function cmdVary(a) {
  if (!a.pos[0]) throw new CliError("vary <card> [--n 3]", "INVALID_PARAM");
  await hosted(a, async (h) => {
    const c = await canvasFor(h, a);
    const src = await sourceCard(c, a.pos[0]);
    const n = Math.max(1, Math.min(8, num(a, "n") ?? 1));
    const calls = await againCalls(a, c, src, n);
    await runCalls(a, c, calls, src.kind === "video" ? 900 : src.kind === "text" ? 600 : 300);
  });
}
async function cmdRetry(a) {
  await hosted(a, async (h) => {
    const c = await canvasFor(h, a);
    const cards = await readCanvas(c.h.ctx.api, c.id);
    const named2 = a.pos.length ? a.pos : cards.filter((card) => card.status === "failed").map((card) => card.ref);
    if (!named2.length) return out({ canvas: c.id, url: c.url, cards: [], note: "No failed cards on this canvas." });
    const calls = [];
    let longest = 300;
    for (const name of named2) {
      const src = await sourceCard(c, name);
      if (src.card && src.card.status !== "failed" && a.pos.length)
        throw new CliError(
          `${src.path} hasn't failed (${src.card.status ?? "no status"}): \`vary\` makes another one.`,
          "INVALID_PARAM"
        );
      if (src.kind === "video") {
        calls.push({ tool: "video_action", args: { nodeId: src.path, edit: { action: "retry" } } });
        longest = 900;
      } else calls.push(...await againCalls(a, c, src, 1));
    }
    await runCalls(a, c, calls, longest);
  });
}
var isTaskId = (s) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s) || /^[a-z]+(?:_[a-z]+)*_[\w-]{8,}$/.test(s);
async function cmdWait(a) {
  const tasks = a.pos.filter(isTaskId);
  const names = a.pos.filter((p) => !isTaskId(p));
  await hosted(a, async (h) => {
    const seconds = waitSeconds(a, 900);
    const waited = await Promise.all(tasks.map((taskId) => waitTask(h, taskId, seconds)));
    const cards = names.length || !tasks.length ? await waitCards(a, h, names, seconds) : void 0;
    out({
      ...cards ? { canvas: cards.canvas, url: cards.url } : {},
      ...tasks.length ? { tasks: waited.map(entryOf) } : {},
      ...cards ? { cards: cards.cards } : {}
    });
    if (waited.some(stopped) || cards?.failed) process.exitCode = 1;
  });
}
async function waitCards(a, h, names, seconds) {
  const c = await canvasFor(h, a);
  const ids = /* @__PURE__ */ new Set();
  if (names.length) {
    const now = await c.now();
    for (const name of names) {
      const path = await c.path(name);
      const id = now.files.find((file) => file.path === path)?.id;
      if (id) ids.add(id);
    }
  }
  const until = Date.now() + seconds * 1e3;
  let watched = [];
  for (; ; ) {
    const all = await readCanvas(h.ctx.api, c.id);
    watched = names.length ? all.filter((card) => ids.has(card.id)) : all.filter((card) => card.status === "running" || card.status === "init");
    if (!names.length) for (const card of watched) ids.add(card.id);
    if (names.length === 0 && ids.size) watched = all.filter((card) => ids.has(card.id));
    const going = watched.filter((card) => card.status === "running" || card.status === "init");
    if (!going.length || Date.now() >= until) break;
    log(`${watched.length - going.length}/${watched.length} done`);
    await new Promise((r) => setTimeout(r, 5e3));
  }
  return {
    canvas: c.id,
    url: c.url,
    failed: watched.some((card) => card.status === "failed"),
    cards: watched.map(
      (card) => defined({
        ref: card.ref,
        kind: card.kind,
        title: card.title ?? void 0,
        status: card.status === "init" ? "running" : card.status,
        url: card.url,
        error: card.status === "failed" ? card.error : void 0
      })
    )
  };
}

// scripts/commands/models.ts
init_http();
var KINDS = ["image", "video", "text", "audio"];
var isKind = (word) => KINDS.includes(word);
var round = (n) => n >= 10 ? Math.round(n) : Math.round(n * 100) / 100;
var priceOf = (price) => {
  if (!price) return "-";
  if (price.per === "1k_tokens")
    return `${round(price.input)}/${round(price.output)} per 1k in/out${price.callAtMost !== void 0 ? `, ≤ ${Math.ceil(price.callAtMost)} a call` : ""}`;
  return `${price.estimated ? "~" : ""}${round(price.credits)} per ${price.per}`;
};
function offersOf(m) {
  const all = [m.params ?? {}, ...Object.values(m.params?.byMode ?? {})];
  const list = (key) => all.flatMap((p) => Array.isArray(p[key]) ? p[key] : []);
  const context2 = (kind) => all.some((p) => !!p.contextFiles?.[kind]);
  const upscale = m.upscale ?? m.params?.upscale;
  return [
    list("outputFormats").includes("svg") ? "svg" : "",
    list("backgrounds").includes("transparent") ? "transparent" : "",
    all.some((p) => p.webSearch === true) ? "web search" : "",
    all.some((p) => p.maskEdit === true) ? "mask" : "",
    context2("video") ? "video context" : "",
    context2("pdf") ? "pdf context" : "",
    upscale?.tiers?.length ? `upscale ${upscale.tiers.join("/")}` : "",
    upscale?.scales?.length ? `upscale ${upscale.scales.map((n) => `${n}x`).join("/")}` : ""
  ].filter(Boolean).join(", ");
}
var verdictOf = (m) => m.payable === true ? "pays" : m.payable === false ? `not now${m.reason ? ` (${m.reason})` : ""}` : "?";
async function listed2(a, kind) {
  const ctx = await context(a).catch(() => null);
  if (!ctx || !mcpUrlFor(ctx.site)) return void 0;
  return hosted(a, async (h) => {
    if (!await takes(h, "list_models")) return void 0;
    const canvasId = flag(a, "canvas") ? (await canvasOf(h.ctx, a)).id : void 0;
    const answer = await h.call("list_models", { ...kind ? { kind } : {}, ...canvasId ? { canvasId } : {} });
    if (answer.isError) throw new CliError(messageOf(answer.answer) ?? "list_models refused.", "ERROR");
    return answer.answer;
  });
}
async function cmdModels(a) {
  const kind = a.pos.find(isKind);
  const id = a.pos.find((p) => !isKind(p));
  if (!id) {
    const list = await listed2(a, kind);
    if (list) return printListed(list, kind);
  }
  const ctx = await context(a).catch(() => null);
  const catalog = await fetchCatalog(ctx?.session.workerURL ?? workerFor(siteUrl()), { fresh: has(a, "fresh") });
  if (id) {
    const m = catalog[id] ?? Object.entries(catalog).find(([, v]) => v.title?.toLowerCase() === id.toLowerCase())?.[1];
    if (!m) throw new CliError(`No model "${id}".`, "INVALID_MODEL");
    const { logo: _l, icon: _i, descI18n: _d, titleI18n: _t, ...rest2 } = m;
    return out({ id, ...rest2 });
  }
  const kinds = kind ? [kind] : KINDS;
  const note = ctx ? "This server has no list_models yet: the catalogue's models, without whether your credits pay for each." : "Signed out: the catalogue's models. `login` for whether your credits pay for each.";
  if (mode.json)
    return out({
      models: kinds.flatMap((k) => {
        const fallback = defaultModel(catalog, k);
        return modelsOf(catalog, k).map(([mid, m]) => ({
          kind: k,
          id: mid,
          name: m.title ?? mid,
          ...mid === fallback ? { default: true } : {},
          payable: null
        }));
      }),
      note
    });
  for (const k of kinds) {
    console.log(`
${k.toUpperCase()}  (default: ${defaultModel(catalog, k)})`);
    for (const [mid, m] of modelsOf(catalog, k)) console.log(`  ${modelLine(mid, m)}`);
  }
  console.log(`
${note}
\`models <id>\` for one model's full limits. 1 credit = $0.001.`);
}
function printListed(list, kind) {
  if (mode.json) return out(list);
  for (const k of kind ? [kind] : KINDS) {
    const models = list.models.filter((m) => m.kind === k);
    if (!models.length) continue;
    console.log(`
${k.toUpperCase()}`);
    for (const m of models) {
      const offers = offersOf(m);
      console.log(
        `  ${m.id.padEnd(30)} ${m.name.padEnd(24)} ${(m.tier ?? "").padEnd(8)} ${priceOf(m.price).padEnd(34)} ${verdictOf(m)}${m.default ? "  (default)" : ""}${offers ? `
  ${"".padEnd(30)} offers: ${offers}` : ""}`
      );
    }
  }
  if (list.payer === "team") log("The canvas's team pays.");
  console.log(`
${list.note}
\`models <id>\` for one model's full limits. 1 credit = $0.001.`);
}

// scripts/commands/on-canvas.ts
init_http();
var HOSTED_OPERATIONS = {
  focusCanvasNodes: "show_user",
  layoutCanvas: "layout_canvas",
  cardTool: "card_tool",
  breakdownVideo: "break_down_video",
  makeCharacter: "make_character",
  addToCut: "add_to_cut",
  buildDirectorStage: "build_director_stage",
  shootDirectorShot: "shoot_director_shot",
  imageAction: "image_action",
  videoAction: "video_action",
  characterAction: "character_action",
  storyboardAction: "storyboard_action",
  directorAction: "director_action",
  canvasComment: "canvas_comment",
  configureCanvas: "configure_canvas",
  makeTransparentImage: "make_transparent_image",
  makeBoardFilm: "make_board_film"
};
async function onCanvas(a, tool, build) {
  await hosted(a, async (h) => {
    const c = await canvasFor(h, a);
    const args = await build(c.path);
    report(await h.call(tool, { canvasId: c.id, ...args }), { canvas: c.id, url: c.url, tool });
  });
}
async function making(a, tool, build, seconds) {
  await hosted(a, async (h) => {
    const c = await canvasFor(h, a);
    await runCalls(a, c, [{ tool, args: await build(c.path) }], seconds);
  });
}
var named = async (path, name, what = "card") => {
  if (!name) throw new CliError(`Name the ${what}.`, "INVALID_PARAM");
  return path(name);
};
var LAYOUTS = {
  row: "row(cards, { gap })",
  column: "column(cards, { gap })",
  grid: "grid(cards, { gap, ...(columns ? { columns } : {}) })",
  left: 'align(cards, "left")',
  top: 'align(cards, "top")',
  hdistribute: 'distribute(cards, "h")',
  vdistribute: 'distribute(cards, "v")'
};
function layoutScript(ids, as, opts = {}) {
  if (as && !LAYOUTS[as]) throw new CliError(`--as takes ${Object.keys(LAYOUTS).join(", ")}.`, "INVALID_PARAM");
  if (as && !ids.length) throw new CliError("Name the cards to lay out with --as.", "INVALID_PARAM");
  if (!ids.length) return "tidy()";
  return [
    `const cards = ${JSON.stringify(ids)}.map((id) => node({ ids: id }))`,
    `const gap = ${opts.gap ?? 48}, columns = ${opts.columns ?? 0}`,
    as ? LAYOUTS[as] : "tidy(cards)"
  ].join("\n");
}
async function cardIds(c, names) {
  const now = await c.now();
  const ids = [];
  for (const name of names) {
    const path = await c.path(name);
    const id = now.files.find((file) => file.path === path)?.id;
    if (!id) throw new CliError(`${path} has no card on the canvas to move.`, "NOT_FOUND");
    ids.push(id);
  }
  return ids;
}
async function cmdTidy(a) {
  await hosted(a, async (h) => {
    const c = await canvasFor(h, a);
    const ids = await cardIds(c, a.pos);
    const script = layoutScript(ids, flag(a, "as"), { gap: num(a, "gap") });
    report(await h.call("layout_canvas", { canvasId: c.id, script }), {
      canvas: c.id,
      url: c.url,
      tool: "layout_canvas"
    });
  });
}
async function cmdDo(a) {
  const operation = a.pos[0];
  if (!operation)
    throw new CliError(
      "do <operation> --input '{…}'  (a canvas operation by its name, or its hosted tool's)",
      "INVALID_PARAM"
    );
  const tool = HOSTED_OPERATIONS[operation] ?? (Object.values(HOSTED_OPERATIONS).includes(operation) ? operation : void 0);
  if (!tool)
    throw new CliError(
      `${operation} has no hosted tool. Operations: ${Object.keys(HOSTED_OPERATIONS).join(", ")} (or \`tools\`, and \`call <tool> '{…}'\`).`,
      "INVALID_PARAM"
    );
  let input;
  try {
    input = JSON.parse(flag(a, "input") ?? a.pos[1] ?? "{}");
  } catch {
    throw new CliError("--input must be a JSON object.", "INVALID_PARAM");
  }
  if (!input || Array.isArray(input) || typeof input !== "object")
    throw new CliError("--input must be a JSON object.", "INVALID_PARAM");
  await onCanvas(a, tool, async () => input);
}
async function cmdSoundtrack(a) {
  const voice = flag(a, "voice");
  const words = voice && voice !== "true" ? voice : void 0;
  const text = words ?? a.pos.slice(1).join(" ").trim();
  if (!a.pos[0] || !text)
    throw new CliError(
      'soundtrack <clip> "the music: style, mood, instruments"  ·  soundtrack <clip> --voice "the words"',
      "INVALID_PARAM"
    );
  await hosted(a, async (h) => {
    const c = await canvasFor(h, a);
    const args = {
      nodeId: await c.path(a.pos[0]),
      tool: "soundtrack",
      soundtrack: words ? "voice" : "music",
      text
    };
    if (!words && !mode.dryRun) {
      const plan = await h.call("card_tool", { canvasId: c.id, ...args });
      const planVersion = plan.answer?.planVersion;
      if (plan.isError || typeof planVersion !== "string")
        return report(plan, { canvas: c.id, url: c.url, tool: "card_tool" });
      args.planVersion = planVersion;
    }
    await runCalls(a, c, [{ tool: "card_tool", args }], 1200);
  });
}
var ON_CANVAS = {
  selection: (a) => onCanvas(a, "read_selection", async () => ({})),
  focus: (a) => onCanvas(a, "show_user", async (path) => {
    if (!a.pos.length) throw new CliError("Name at least one card to focus.", "INVALID_PARAM");
    return { nodeIds: await Promise.all(a.pos.map(path)) };
  }),
  tidy: cmdTidy,
  split: (a) => making(
    a,
    "card_tool",
    async (path) => ({
      nodeId: await named(path, a.pos[0]),
      tool: "split",
      rows: num(a, "rows") ?? 2,
      cols: num(a, "cols") ?? 2
    }),
    300
  ),
  angles: (a) => making(
    a,
    "card_tool",
    async (path) => ({
      nodeId: await named(path, a.pos[0]),
      tool: "angles",
      ...flags(a, "angles").length ? { angles: flags(a, "angles") } : {}
    }),
    600
  ),
  relight: (a) => making(
    a,
    "card_tool",
    async (path) => ({
      nodeId: await named(path, a.pos[0]),
      tool: "relight",
      relightPreset: flag(a, "preset") ?? "golden"
    }),
    600
  ),
  // One new picture card that keeps its layers (`save <it> --layers` downloads them, with where each sits).
  layers: (a) => making(
    a,
    "card_tool",
    async (path) => ({
      nodeId: await named(path, a.pos[0]),
      tool: "layers",
      ...num(a, "count") !== void 0 ? { layerCount: num(a, "count") } : {}
    }),
    600
  ),
  vectorize: (a) => making(a, "card_tool", async (path) => ({ nodeId: await named(path, a.pos[0]), tool: "vectorize" }), 600),
  lipsync: (a) => making(
    a,
    "card_tool",
    async (path) => ({
      nodeId: await named(path, a.pos[0], "clip"),
      tool: "lipsync",
      withNodeId: await named(path, flag(a, "with"), "sound card (--with)")
    }),
    1200
  ),
  motion: (a) => making(
    a,
    "card_tool",
    async (path) => ({
      nodeId: await named(path, a.pos[0], "clip"),
      tool: "motion-transfer",
      withNodeId: await named(path, flag(a, "with"), "character picture (--with)")
    }),
    1200
  ),
  soundtrack: cmdSoundtrack,
  breakdown: (a) => making(
    a,
    "break_down_video",
    async (path) => ({ nodeId: await named(path, a.pos[0], "clip"), layoutReference: has(a, "layout") }),
    900
  ),
  character: (a) => making(
    a,
    "make_character",
    async (path) => {
      const name = flag(a, "name");
      if (!name)
        throw new CliError(
          'character <picture> --name "Mia" [--subject human|animal|anthro|creature] [--style auto|realistic|anime|cartoon3d|picturebook|mascot|pixel]',
          "INVALID_PARAM"
        );
      return {
        nodeId: await named(path, a.pos[0], "picture"),
        name,
        description: flag(a, "description") ?? "",
        subject: flag(a, "subject") ?? "human",
        style: flag(a, "style") ?? "auto"
      };
    },
    900
  ),
  cut: (a) => onCanvas(a, "add_to_cut", async (path) => {
    if (!a.pos.length) throw new CliError("cut <card…> [--into <cut>] [--start s]", "INVALID_PARAM");
    return {
      nodeIds: await Promise.all(a.pos.map(path)),
      ...flag(a, "into") ? { cutNodeId: await path(flag(a, "into")) } : {},
      start: num(a, "start") ?? 0
    };
  }),
  stage: (a) => making(
    a,
    "build_director_stage",
    async (path) => {
      const idea = a.pos.join(" ").trim();
      if (!idea)
        throw new CliError(
          'stage "who is where, what they do, how each shot frames and moves" [--cast <character cards>] [--into <stage>] [--add]',
          "INVALID_PARAM"
        );
      return {
        idea,
        mode: has(a, "add") ? "add" : "replace",
        ...flag(a, "into") ? { nodeId: await path(flag(a, "into")) } : {},
        ...flag(a, "title") ? { title: flag(a, "title") } : {},
        characterNodeIds: await Promise.all(flags(a, "cast").map(path))
      };
    },
    300
  ),
  shoot: (a) => making(
    a,
    "shoot_director_shot",
    async (path) => ({
      nodeId: await named(path, a.pos[0], "stage"),
      ...flag(a, "shots") ? { shots: flag(a, "shots") === "all" ? "all" : flags(a, "shots") } : {}
    }),
    900
  ),
  do: cmdDo
};

// scripts/commands/organising.ts
import { readFileSync as readFileSync8 } from "node:fs";
init_desk();
init_http();
var parentOf = (path) => path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
var inDir = (dir2, name) => dir2 ? `${dir2}/${name}` : name;
function dryRun2(c, calls) {
  out({
    dryRun: true,
    canvas: c.created ? null : c.id,
    calls: calls.map(({ tool, args }) => ({ tool, args: { canvasId: c.created ? "(new)" : c.id, ...args } })),
    note: "Nothing was sent."
  });
}
async function dirOf(a, c) {
  if (flag(a, "into")) return c.folder(flag(a, "into"));
  return flag(a, "group") ? nameFromTitle(flag(a, "group")) : "";
}
async function cmdAdd(a) {
  if (!a.pos.length) throw new CliError("add <file|url> […]", "INVALID_PARAM");
  await hosted(a, async (h) => {
    const c = await canvasFor(h, a, "Imports");
    const dir2 = await dirOf(a, c);
    const title = a.pos.length === 1 ? flag(a, "title") : void 0;
    const paths = [];
    for (const input of a.pos) paths.push(await addFile(c, input, dir2, title ? nameFromTitle(title) : void 0));
    if (mode.dryRun)
      return dryRun2(
        c,
        paths.map((path, i) => ({
          tool: "write",
          args: { path, [/^https?:/i.test(a.pos[i]) ? "url" : "upload"]: a.pos[i] }
        }))
      );
    const now = await c.now(true);
    out({
      canvas: c.id,
      url: c.url,
      added: paths.map((path) => ({
        path,
        ref: now.files.find((file) => file.path === path)?.id?.slice(0, 8) ?? null
      }))
    });
  });
}
async function cmdNote(a) {
  const text = a.pos.join(" ").trim() || (flag(a, "file") ? readFileSync8(flag(a, "file"), "utf8") : "");
  if (!text.trim()) throw new CliError('note "text" (or --file notes.md)', "INVALID_PARAM");
  await hosted(a, async (h) => {
    const c = await canvasFor(h, a, titleFrom2(text, 24));
    const dir2 = await dirOf(a, c);
    const path = freeName(await c.now(), dir2, `${nameFromTitle(flag(a, "title") ?? titleFrom2(text))}.md`);
    const args = { path, content: text, expect: "none" };
    if (mode.dryRun) return dryRun2(c, [{ tool: "write", args: { ...args, content: `${text.slice(0, 200)}…` } }]);
    const answer = await h.call("write", { canvasId: c.id, ...args });
    const now = await c.now(true);
    report(answer, {
      canvas: c.id,
      url: c.url,
      tool: "write",
      path,
      ref: now.files.find((f) => f.path === path)?.id?.slice(0, 8) ?? null
    });
  });
}
async function cmdWrite(a) {
  const text = a.pos.slice(1).join(" ").trim() || (flag(a, "file") ? readFileSync8(flag(a, "file"), "utf8") : "");
  if (!a.pos[0] || !text) throw new CliError('write <text card> "new text" (or --file)', "INVALID_PARAM");
  await hosted(a, async (h) => {
    const c = await canvasFor(h, a);
    const path = await c.path(a.pos[0]);
    report(await h.call("write", { canvasId: c.id, path, content: text }), {
      canvas: c.id,
      url: c.url,
      tool: "write",
      path
    });
  });
}
async function layout(c, script) {
  report(await c.h.call("layout_canvas", { canvasId: c.id, script }), {
    canvas: c.id,
    url: c.url,
    tool: "layout_canvas"
  });
}
async function cmdMove(a) {
  const rel = ["right-of", "left-of", "below", "above"].find((k) => flag(a, k));
  const to = flag(a, "to");
  if (!a.pos[0] || !rel && !to)
    throw new CliError("move <card> --to x,y | --right-of c | --left-of c | --below c | --above c", "INVALID_PARAM");
  const at = to ? /^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/.exec(to) : void 0;
  if (to && !at) throw new CliError("--to x,y (top-left, canvas units)", "INVALID_PARAM");
  await hosted(a, async (h) => {
    const c = await canvasFor(h, a);
    const [id] = await cardIds(c, [a.pos[0]]);
    const card = `node({ ids: ${JSON.stringify(id)} })`;
    if (at) return layout(c, `${card}.at(${Number(at[1])}, ${Number(at[2])})`);
    const [target] = await cardIds(c, [flag(a, rel)]);
    const method = { "right-of": "rightOf", "left-of": "leftOf", below: "below", above: "above" }[rel];
    await layout(c, `${card}.${method}(node({ ids: ${JSON.stringify(target)} }), ${num(a, "gap") ?? 48})`);
  });
}
async function cmdArrange(a) {
  if (!a.pos.length)
    throw new CliError("arrange <card> <card> … --as row|column|grid  (or arrange <group>)", "INVALID_PARAM");
  await hosted(a, async (h) => {
    const c = await canvasFor(h, a);
    if (a.pos.length === 1 && !flag(a, "as")) {
      const folder = await c.folder(a.pos[0]);
      return report(await h.call("write", { canvasId: c.id, path: folder, layout: "auto" }), {
        canvas: c.id,
        url: c.url,
        tool: "write",
        path: folder
      });
    }
    const as = flag(a, "as") ?? "row";
    if (!LAYOUTS[as]) throw new CliError(`--as takes ${Object.keys(LAYOUTS).join(", ")}.`, "INVALID_PARAM");
    await layout(c, layoutScript(await cardIds(c, a.pos), as, { gap: num(a, "gap"), columns: num(a, "cols") }));
  });
}
async function cmdGroup(a) {
  if (!a.pos.length) throw new CliError('group <card> <card> … --name "name"', "INVALID_PARAM");
  await hosted(a, async (h) => {
    const c = await canvasFor(h, a);
    const from = await Promise.all(a.pos.map((name) => c.path(name)));
    const to = nameFromTitle(flag(a, "name") ?? "Group");
    report(await h.call("move", { canvasId: c.id, ...moveInto([...new Set(from)], to) }), {
      canvas: c.id,
      url: c.url,
      tool: "move",
      group: to
    });
  });
}
async function cmdUngroup(a) {
  if (!a.pos[0]) throw new CliError("ungroup <group>", "INVALID_PARAM");
  await hosted(a, async (h) => {
    const c = await canvasFor(h, a);
    const folder = await c.folder(a.pos[0]);
    const from = (await c.now()).files.filter((file) => parentOf(file.path) === folder).map((file) => file.path);
    if (!from.length) throw new CliError(`${folder} has no cards of its own to move out.`, "INVALID_PARAM");
    report(await h.call("move", { canvasId: c.id, ...moveInto(from, parentOf(folder)) }), {
      canvas: c.id,
      url: c.url,
      tool: "move",
      ungrouped: folder
    });
  });
}
async function cmdRename(a) {
  const title = a.pos.slice(1).join(" ").trim();
  if (!a.pos[0] || !title) throw new CliError('rename <card|group|canvas> "new title"', "INVALID_PARAM");
  await hosted(a, async (h) => {
    const c = await canvasFor(h, a);
    if (a.pos[0] === "canvas") {
      if (await takes(h, "rename_canvas"))
        return report(await h.call("rename_canvas", { canvasId: c.id, title }), { tool: "rename_canvas" });
      await rest(h.ctx.api, `conversation?id=eq.${c.id}`, {
        method: "PATCH",
        json: { title },
        prefer: "return=minimal"
      });
      return out({ canvasId: c.id, title, url: c.url });
    }
    let from;
    let group = false;
    try {
      from = await c.path(a.pos[0]);
    } catch (e) {
      if (!(e instanceof CliError && e.code === "NOT_FOUND")) throw e;
      from = await c.folder(a.pos[0]).catch(() => {
        throw e;
      });
      group = true;
    }
    const to = inDir(parentOf(from), group ? nameFromTitle(title) : renamed(nameOf(from), title));
    if (to === from) return out({ canvas: c.id, path: to, unchanged: true });
    report(await h.call("move", { canvasId: c.id, from, to }), { canvas: c.id, url: c.url, tool: "move", path: to });
  });
}
async function cmdLink(a, remove) {
  if (!a.pos[0] || !a.pos[1])
    throw new CliError(`${remove ? "unlink" : "link"} <from card> <to card>`, "INVALID_PARAM");
  await hosted(a, async (h) => {
    const c = await canvasFor(h, a);
    const [from, to] = [await c.path(a.pos[0]), await c.path(a.pos[1])];
    const now = await c.now();
    const toId = now.files.find((file) => file.path === to)?.id;
    const card = toId ? (await readCanvas(h.ctx.api, c.id)).find((x) => x.id === toId) : void 0;
    const has2 = (card?.references ?? []).map((id) => now.files.find((file) => file.id === id)?.path).filter((path) => !!path);
    const references = remove ? has2.filter((path) => path !== from) : [.../* @__PURE__ */ new Set([...has2, from])];
    if (remove && references.length === has2.length)
      return out({ canvas: c.id, unchanged: true, note: `${to} doesn't take ${from}.` });
    report(await h.call("write", { canvasId: c.id, path: to, references }), {
      canvas: c.id,
      url: c.url,
      tool: "write",
      [remove ? "unlinked" : "linked"]: `${from} → ${to}`
    });
  });
}
async function cmdCopy(a) {
  if (!a.pos[0]) throw new CliError("copy <card>", "INVALID_PARAM");
  await hosted(a, async (h) => {
    const c = await canvasFor(h, a);
    const from = await c.path(a.pos[0]);
    const path = freeName(await c.now(), parentOf(from), nameOf(from));
    report(await h.call("write", { canvasId: c.id, path, from, expect: "none" }), {
      canvas: c.id,
      url: c.url,
      tool: "write",
      path,
      from
    });
  });
}
async function cmdDelete(a) {
  if (!a.pos.length) throw new CliError("delete <card|group> […]", "INVALID_PARAM");
  await hosted(a, async (h) => {
    const c = await canvasFor(h, a);
    const paths = [];
    for (const name of a.pos)
      paths.push(
        await c.path(name).catch(async (e) => {
          if (!(e instanceof CliError && e.code === "NOT_FOUND")) throw e;
          return c.folder(name).catch(() => {
            throw e;
          });
        })
      );
    if (mode.dryRun)
      return dryRun2(
        c,
        paths.map((path) => ({ tool: "delete", args: { path } }))
      );
    const deleted = [];
    for (const path of paths) {
      log(`Deleting ${path}…`);
      const answer = await h.call("delete", { canvasId: c.id, path });
      deleted.push({ path, ...entryOf(answer) });
      if (stopped(answer)) {
        process.exitCode = 1;
        if (answer.isError) log(messageOf(answer.answer) ?? "");
      }
    }
    out({ canvas: c.id, url: c.url, tool: "delete", deleted });
  });
}

// scripts/commands/seeing.ts
import { mkdirSync as mkdirSync8, readFileSync as readFileSync9, writeFileSync as writeFileSync8 } from "node:fs";
import { tmpdir } from "node:os";
import { join as join8 } from "node:path";
init_desk();
init_http();

// scripts/lib/layers.ts
init_desk();
import { mkdirSync as mkdirSync7, writeFileSync as writeFileSync7 } from "node:fs";
import { join as join7, resolve as resolve4 } from "node:path";
var finite = (v) => typeof v === "number" && Number.isFinite(v);
var positive = (v) => finite(v) && v > 0;
var pictureOf = (data) => {
  const pick2 = (v) => str(Array.isArray(v) ? v[v.length - 1] : v)?.trim() ?? "";
  return pick2(data.imageURL) || pick2(data.value);
};
function layerOf(value) {
  const l = obj(value);
  const url = str(l?.url);
  if (!l || !url || !/^https?:/.test(url)) return void 0;
  if (!positive(l.width) || !positive(l.height) || !finite(l.x) || !finite(l.y) || !positive(l.scale)) return void 0;
  return {
    url,
    name: str(l.name) ?? "",
    width: l.width,
    height: l.height,
    visible: l.visible !== false,
    opacity: finite(l.opacity) ? Math.min(1, Math.max(0, l.opacity)) : 1,
    x: l.x,
    y: l.y,
    scale: l.scale,
    ...finite(l.rotation) && l.rotation !== 0 ? { rotation: l.rotation } : {},
    ...l.background === true ? { background: true } : {}
  };
}
function layersOf(data) {
  const doc = obj(data.layers);
  if (doc?.version !== 1 || !positive(doc.width) || !positive(doc.height) || !Array.isArray(doc.layers))
    return void 0;
  const layers = doc.layers.map(layerOf);
  if (!layers.length || layers.some((l) => !l)) return void 0;
  if (str(doc.composite) !== pictureOf(data)) return void 0;
  return { width: Math.round(doc.width), height: Math.round(doc.height), layers };
}
var DRAW = "Bottom to top on a width × height picture: each visible layer at its opacity, its centre at (x, y), scaled by scale (picture pixels per layer pixel), turned by rotation degrees clockwise. A split's layers each cover the whole picture, so drawing them in order (alpha over) makes it again.";
var slug = (s) => s.normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 40);
async function saveLayers(doc, dir2, card) {
  const folder = resolve4(dir2);
  mkdirSync7(folder, { recursive: true });
  const pad = Math.max(2, String(doc.layers.length).length);
  const files = await Promise.all(
    doc.layers.map(async (layer, i) => {
      const ext = /\.(png|webp|jpe?g)(\?|$)/i.exec(layer.url)?.[1]?.toLowerCase() ?? "png";
      const name = `${String(i + 1).padStart(pad, "0")}${slug(layer.name) ? `-${slug(layer.name)}` : layer.background ? "-background" : ""}.${ext}`;
      await download(layer.url, join7(folder, name));
      return name;
    })
  );
  const file = join7(folder, "layers.json");
  writeFileSync7(
    file,
    `${JSON.stringify(
      {
        card: card.ref,
        ...card.title ? { title: card.title } : {},
        ...card.picture ? { picture: card.picture } : {},
        width: doc.width,
        height: doc.height,
        draw: DRAW,
        layers: doc.layers.map((layer, i) => ({ file: files[i], ...layer }))
      },
      null,
      2
    )}
`
  );
  return { dir: folder, json: file, files: files.map((name) => join7(folder, name)) };
}

// scripts/commands/seeing.ts
var STATES = { running: "generating", generating: "generating", failed: "failed" };
async function cmdLook(a) {
  const status = flag(a, "status");
  if (status && !STATES[status]) throw new CliError("--status takes running or failed.", "INVALID_PARAM");
  await hosted(a, async (h) => {
    const c = await canvasFor(h, a);
    const words = a.pos.join(" ").trim();
    const args = {
      canvasId: c.id,
      ...words ? { match: words } : {},
      ...flag(a, "kind") ? { kind: flag(a, "kind") } : {},
      ...status ? { state: STATES[status] } : {},
      ...flag(a, "by") ? { by: flag(a, "by") } : {}
    };
    report(await h.call("list", args), { canvas: c.id, title: c.title, url: c.url, tool: "list" });
  });
}
async function cmdRead(a) {
  if (!a.pos.length) throw new CliError("read <card> [card…]", "INVALID_PARAM");
  await hosted(a, async (h) => {
    const c = await canvasFor(h, a);
    const paths = [];
    for (const name of a.pos) paths.push(await c.path(name));
    const answers = [];
    for (const path of paths) answers.push(await h.call("read", { canvasId: c.id, path }));
    if (answers.length === 1) return report(answers[0], { canvas: c.id, url: c.url, tool: "read", path: paths[0] });
    if (!mode.json && answers.every((x) => typeof x.answer === "string" && !x.isError))
      return void process.stdout.write(
        `${answers.map((x) => `${x.answer}${x.pictures ? `
Pictures: ${x.pictures.join(" ")}` : ""}`).join("\n\n---\n\n")}
`
      );
    out({ canvas: c.id, url: c.url, tool: "read", cards: answers.map((x, i) => ({ path: paths[i], ...entryOf(x) })) });
    if (answers.some(stopped)) process.exitCode = 1;
  });
}
async function cmdShots(a) {
  const ctx = await context(a);
  const canvas = await canvasOf(ctx, a);
  const cards = await readCanvas(ctx.api, canvas.id);
  const chosen = a.pos.length ? a.pos.map((r) => findCard(cards, r)) : cards.filter((c) => (c.kind === "image" || c.kind === "video") && c.url).slice(-(num(a, "last") ?? 12));
  const dir2 = flag(a, "out") ?? join8(tmpdir(), "flowith-shots", canvas.id.slice(0, 8));
  mkdirSync8(dir2, { recursive: true });
  const files = await Promise.all(
    chosen.map(async (c) => {
      const src = has(a, "full") ? c.url : c.preview ?? (c.kind === "image" ? c.url : void 0);
      if (!src) {
        return {
          ref: c.ref,
          kind: c.kind,
          skipped: c.kind === "video" ? "no preview frame yet; use --full for the clip" : "no media"
        };
      }
      const path = fileFor(
        dir2,
        c.ref,
        c.title,
        src,
        c.kind === "video" && !has(a, "full") ? "jpg" : c.kind === "video" ? "mp4" : "png"
      );
      try {
        await download(src, path);
        const head = readFileSync9(path).subarray(0, 26);
        const alpha = head.length > 25 && head.readUInt32BE(0) === 2303741511 && (head[25] === 6 || head[25] === 4);
        return {
          ref: c.ref,
          kind: c.kind,
          title: c.title,
          file: path,
          ...alpha ? { note: "PNG with transparency: transparent areas may still show colour in a viewer" } : {}
        };
      } catch (e) {
        return { ref: c.ref, kind: c.kind, error: e.message };
      }
    })
  );
  out({ dir: dir2, files, hint: "Open each file to see it (your Read tool shows images)." });
}
async function cmdSave(a) {
  const ctx = await context(a);
  const canvas = await canvasOf(ctx, a);
  const cards = await readCanvas(ctx.api, canvas.id);
  if (!a.pos.length) throw new CliError("save <card…> [--out dir] [--layers]", "INVALID_PARAM");
  const dir2 = flag(a, "out") ?? ".";
  const saved = [];
  for (const r of a.pos) {
    const c = findCard(cards, r);
    if (c.text && !c.url) {
      const path = fileFor(dir2, c.ref, c.title, "x.md", "md");
      mkdirSync8(dir2, { recursive: true });
      writeFileSync8(path, c.text);
      saved.push({ ref: c.ref, file: path });
    } else if (c.url) {
      const path = fileFor(dir2, c.ref, c.title, c.url, c.kind === "video" ? "mp4" : c.kind === "audio" ? "mp3" : "png");
      const file = await download(c.url, path);
      const doc = c.kind === "image" ? layersOf(c.data) : void 0;
      if (has(a, "layers") && doc) {
        const layers = await saveLayers(doc, path.replace(/\.[^.]+$/, "-layers"), {
          ref: c.ref,
          title: c.title,
          picture: path
        });
        saved.push({ ref: c.ref, ...file, layers });
      } else if (has(a, "layers")) {
        process.exitCode = 1;
        saved.push({
          ref: c.ref,
          ...file,
          layers: null,
          note: `${c.ref} keeps no layers: \`layers ${c.ref}\` splits a picture into them, as one new card that keeps them (wait for it, then save that card).`
        });
      } else
        saved.push({
          ref: c.ref,
          ...file,
          ...doc ? { note: `It keeps ${doc.layers.length} layers: --layers downloads them.` } : {}
        });
    } else saved.push({ ref: c.ref, skipped: "nothing to save yet" });
  }
  out({ saved });
}

// scripts/commands/session.ts
init_desk();
init_http();
async function cmdLogin(a) {
  const s = await login(agentName(a), (message) => process.stderr.write(`${message}
`), {
    open: !has(a, "no-open"),
    site: flag(a, "site"),
    code: has(a, "code")
  });
  const claims = jwtClaims(s.accessToken);
  const oldLogin = forgetOldLogin();
  out({
    loggedIn: true,
    email: claims.email,
    site: s.site,
    worker: s.workerURL,
    canvas: s.canvas ?? null,
    signedInWith: s.oauthClientId ? "browser" : "code",
    ...oldLogin ? { removedOldLogin: "~/.flowith/bot-session.json" } : {}
  });
}
async function cmdWhoami(a) {
  const ctx = await context(a);
  const claims = jwtClaims(ctx.session.accessToken);
  out({
    email: claims.email,
    userId: ctx.userId,
    site: ctx.site,
    worker: ctx.session.workerURL,
    agent: ctx.api.agent,
    canvas: ctx.session.canvas ? canvasUrl(ctx.site, ctx.session.canvas) : null,
    sessionExpires: claims.exp ? new Date(claims.exp * 1e3).toISOString() : null,
    renews: Boolean(ctx.session.refreshToken)
  });
}
async function cmdCredits(a) {
  await hosted(a, async (h) => report(await h.call("credits", {}), { tool: "credits" }));
}
var creditsOf2 = (r) => r.billing_unit_price != null ? r.tokens_used * r.billing_unit_price / 1e3 : r.tokens_used / 1e3;
async function cmdSpent(a) {
  const ctx = await context(a);
  const canvas = await canvasOf(ctx, a);
  const res = await worker(ctx.api, `/user/model-usage/group-records?groupIds=${canvas.id}`);
  const sinceArg = flag(a, "since");
  const since = sinceArg ? Date.now() - (Number(sinceArg.replace(/[^0-9.]/g, "")) || 0) * (/h$/.test(sinceArg) ? 36e5 : /s$/.test(sinceArg) ? 1e3 : 6e4) : 0;
  const rows = (res?.data ?? []).filter((r) => Date.parse(r.created_at) >= since);
  const byModel = {};
  for (const r of rows) byModel[r.model] = (byModel[r.model] ?? 0) + creditsOf2(r);
  const total = Object.values(byModel).reduce((x, y) => x + y, 0);
  out({
    canvas: canvas.id,
    ...sinceArg ? { since: new Date(since).toISOString() } : {},
    chargedCredits: Math.round(total * 100) / 100,
    byModel: Object.fromEntries(
      Object.entries(byModel).sort((p, q) => q[1] - p[1]).map(([k, v]) => [k, Math.round(v * 100) / 100])
    ),
    note: "Everything charged on this canvas (by you, Flo, other tabs and agents), refunds included; 1 credit = $0.001."
  });
}

// scripts/commands/sync.ts
import { existsSync as existsSync6, mkdirSync as mkdirSync9, watch } from "node:fs";
import { constants } from "node:os";
import { resolve as resolve5 } from "node:path";
init_desk();
init_http();
var WATCH_EVERY_S = 2;
var FATAL = ["NOT_LOGGED_IN", "FORBIDDEN", "NOT_FOUND", "TOO_LARGE", "FOLDER_STATE_INVALID"];
var fatal = (e) => e instanceof CliError && FATAL.includes(e.code);
var retryIn = (failures) => Math.min(2e3 * 2 ** (failures - 1), 3e4);
var reason = (e) => e instanceof Error ? e.message : String(e);
var HELD_NEXT = "Held here, never on the canvas: the canvas's file and yours changed the same lines (or the same picture). In each file with markers, keep what should stay between <<<<<<< yours, ======= and >>>>>>> canvas and delete the marker lines; it goes back on the next round once they're gone. For a file with yoursAt (a picture), the canvas's is at path and yours at yoursAt: put the one to keep at path and delete the copy in .flowith-conflicts/.";
function heldLine(held) {
  if (!held.length) return void 0;
  const marked = held.filter((h) => h.markers);
  const aside = held.filter((h) => h.yoursAt);
  const other = held.filter((h) => !h.markers && !h.yoursAt);
  const parts = [
    marked.length ? `${marked.map((h) => h.path).join(", ")} — resolve the <<<<<<< markers; ${marked.length > 1 ? "they go" : "it goes"} back once they're gone` : "",
    ...aside.map(
      (h) => `${h.path} — the canvas's is there, yours at ${h.yoursAt}; keep one at ${h.path}, delete the other`
    ),
    other.length ? `${other.map((h) => h.path).join(", ")} — goes back on the next round` : ""
  ].filter(Boolean);
  return `${held.length} conflict${held.length > 1 ? "s" : ""} held here: ${parts.join("; ")}`;
}
function roundReport(canvas, url, dir2, round2) {
  const pushed = round2.pushed;
  return {
    canvas: canvas.id,
    url,
    dir: dir2,
    from: round2.base,
    seq: round2.seq,
    handedBack: pushed ? pushed.changed : 0,
    ...pushed?.merged ? { merged: true } : {},
    ...pushed?.conflicts.length ? { conflicts: pushed.conflicts } : {},
    took: round2.pulled.written,
    removed: round2.pulled.removed,
    ...round2.pulled.kept.length ? { keptHere: round2.pulled.kept } : {},
    ...round2.held.length ? { held: round2.held } : {},
    ...round2.held.length ? { next: HELD_NEXT } : pushed?.conflicts.length ? {
      next: "The folder kept both: the newest at each path, this computer's copy beside it as keptAs. Compare them, keep one, delete the other (or the user picks on the canvas: Folder → Conflict), then sync again."
    } : {}
  };
}
async function cmdSync(a) {
  const target = a.pos[0];
  if (!target || a.pos.length > 1)
    throw new CliError("Name one directory: `sync <dir>` (made when missing).", "INVALID_PARAM");
  const dir2 = resolve5(target);
  const ctx = await context(a);
  const canvas = await canvasOf(ctx, a);
  const url = canvasUrl(ctx.site, canvas.id);
  let state = readState(dir2);
  if (state && (state.canvasId !== canvas.id || state.workerURL !== ctx.session.workerURL))
    throw new CliError(
      `${dir2} is kept in step with another canvas's folder (${state.canvasId}${state.workerURL !== ctx.session.workerURL ? `, on ${state.workerURL}` : ""}). Use another directory, or --canvas that canvas.`,
      "FOLDER_CANVAS_MISMATCH"
    );
  const watching = has(a, "watch") && !mode.dryRun;
  let head = null;
  for (let failures2 = 1; ; failures2++) {
    try {
      head = await folderHead(ctx.api, canvas.id);
      break;
    } catch (e) {
      if (!watching || fatal(e)) throw e;
      log(`The folder didn't answer (${reason(e)}); trying again in ${retryIn(failures2) / 1e3} s.`);
      await sleep(retryIn(failures2));
    }
  }
  if (!state) {
    if (head && !isEmptyDirectory(dir2))
      throw new CliError(
        `${dir2} has files and was never synced, and the canvas folder has files too: nothing is merged blind. Sync into an empty directory, then copy yours in.`,
        "FOLDER_NOT_EMPTY"
      );
    state = freshState(ctx.session.workerURL, canvas.id);
  }
  const agent = folderAgent(agentName(a) === "other" ? "local" : agentName(a));
  const message = flag(a, "message") ?? "Synced from a directory on this computer";
  if (mode.dryRun) {
    const local = existsSync6(dir2) ? handBack(dir2, state) : { changed: [], deleted: [] };
    const held = existsSync6(dir2) ? heldReport(dir2, state) : [];
    return out({
      canvas: canvas.id,
      url,
      dir: dir2,
      seq: state.seq,
      head: head?.seq ?? null,
      toHandBack: { changed: local.changed.map((f) => f.path), deleted: local.deleted },
      ...held.length ? { held } : {},
      toTake: (head?.seq ?? null) !== state.seq,
      agent,
      dryRun: true
    });
  }
  mkdirSync9(dir2, { recursive: true });
  await layFlowith(ctx.api, dir2, canvas.id);
  if (!has(a, "watch")) {
    const { round: round2 } = await syncRound(ctx.api, dir2, state, { agent, message });
    const line = heldLine(round2.held);
    if (line) log(line);
    return out(roundReport(canvas, url, dir2, round2));
  }
  const every = (num(a, "every") ?? WATCH_EVERY_S) * 1e3;
  if (!(every >= 2e3)) throw new CliError("--every takes seconds, at least 2.", "INVALID_PARAM");
  let wake;
  let changedHere = false;
  let stopping = false;
  let failures = 0;
  const watcher = watch(dir2, { recursive: true }, (_event, name) => {
    const path = String(name ?? "").split("\\").join("/");
    if (path === STATE_FILE || path.startsWith(`${STATE_FILE}.`) || path.startsWith(`${FLOWITH_DIR}/`) || leftHere(path.slice(path.lastIndexOf("/") + 1)))
      return;
    changedHere = true;
    if (!failures) wake?.();
  });
  const pause = (ms) => new Promise((r) => {
    const timer = setTimeout(r, ms);
    wake = () => {
      clearTimeout(timer);
      r();
    };
  }).finally(() => {
    wake = void 0;
  });
  const stop = (signal) => {
    if (stopping) process.exit(128 + constants.signals[signal]);
    stopping = true;
    wake?.();
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  log(`Keeping ${dir2} in step with the folder of ${url} as ${agent}. Ctrl-C hands back what changed here, then stops.`);
  let rounds = 0;
  let atStart = head;
  try {
    for (; ; ) {
      const last = stopping;
      if (changedHere) await sleep(SETTLE_MS);
      changedHere = false;
      try {
        const due = dueHere(dir2, state) || ((atStart === void 0 ? await folderHead(ctx.api, canvas.id) : atStart)?.seq ?? null) !== state.seq;
        atStart = void 0;
        if (due) {
          const done = await syncRound(ctx.api, dir2, state, { agent, message });
          state = done.state;
          rounds++;
          const report2 = roundReport(canvas, url, dir2, done.round);
          if (mode.json) out(report2);
          const held = heldLine(done.round.held);
          log(
            `v${report2.seq ?? "-"}: ${report2.handedBack} handed back${report2.merged ? " (merged)" : ""}, ${report2.took.length} taken, ${report2.removed.length} removed${report2.conflicts ? `, ${report2.conflicts.length} conflict(s): ${report2.conflicts.map((c) => c.keptAs).join(", ")}` : ""}${held ? `; ${held}` : ""}`
          );
        }
        failures = 0;
      } catch (e) {
        if (fatal(e)) throw e;
        if (last)
          throw new CliError(
            `Stopped, but the last round didn't go through (${reason(e)}); what changed here goes back on the next sync.`,
            e instanceof CliError ? e.code : "ERROR"
          );
        failures++;
        log(`This round didn't go through (${reason(e)}); trying again in ${retryIn(failures) / 1e3} s.`);
      }
      if (last) break;
      if (!stopping) await pause(failures ? retryIn(failures) : every);
    }
  } finally {
    watcher.close();
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
  out({ canvas: canvas.id, url, dir: dir2, seq: state.seq, rounds, stopped: true });
}

// scripts/index.ts
init_http();
var COMMANDS = {
  login: cmdLogin,
  whoami: cmdWhoami,
  status: cmdWhoami,
  credits: cmdCredits,
  tools: cmdTools,
  call: cmdCall,
  logout: async () => {
    const { ended, note } = await logout();
    const oldLogin = forgetOldLogin();
    out({
      signInEnded: ended,
      ...note ? { note } : {},
      ...oldLogin ? { removedOldLogin: "~/.flowith/bot-session.json" } : {}
    });
    if (!ended && note?.startsWith("Couldn't")) process.exitCode = 1;
  },
  canvases: cmdCanvases,
  list: cmdCanvases,
  new: cmdNew,
  use: cmdUse,
  switch: cmdUse,
  open: cmdOpen,
  look: cmdLook,
  read: cmdRead,
  shots: cmdShots,
  save: cmdSave,
  image: cmdImage,
  edit: cmdEdit,
  vary: cmdVary,
  video: cmdVideo,
  text: cmdText,
  speech: (a) => cmdSound(a, "voiceover"),
  music: (a) => cmdSound(a, "music"),
  upscale: cmdUpscale,
  cutout: cmdCutout,
  expand: cmdExpand,
  add: cmdAdd,
  note: cmdNote,
  write: cmdWrite,
  move: cmdMove,
  arrange: cmdArrange,
  group: cmdGroup,
  ungroup: cmdUngroup,
  rename: cmdRename,
  link: (a) => cmdLink(a, false),
  unlink: (a) => cmdLink(a, true),
  copy: cmdCopy,
  delete: cmdDelete,
  wait: cmdWait,
  retry: cmdRetry,
  spent: cmdSpent,
  models: cmdModels,
  sync: cmdSync,
  ...ON_CANVAS
};
var GLOBAL_FLAGS = /* @__PURE__ */ new Set([
  "canvas",
  "agent",
  "bot",
  "json",
  "quiet",
  "help",
  "dry-run",
  "wait",
  "no-wait",
  "timeout",
  "budget"
]);
var PLACEMENT = "title near group into";
var IMAGE_FLAGS = `model ratio size quality n ref transparent background format web-search video pdf ${PLACEMENT}`;
var AGAIN_FLAGS = "model ratio n title group into";
var COMMAND_FLAGS = {
  login: "site no-open code",
  call: "input-file",
  canvases: "limit",
  list: "limit",
  new: "open",
  open: "handoff",
  look: "kind status by",
  shots: "last full out",
  save: "out layers",
  image: IMAGE_FLAGS,
  edit: `${IMAGE_FLAGS} mask`,
  vary: AGAIN_FLAGS,
  retry: AGAIN_FLAGS,
  video: `model ratio duration resolution ref first from last audio no-audio draft extend edit-video ${PLACEMENT}`,
  text: `model ref system title group into`,
  speech: "voice for duration title",
  music: "lyrics duration for instrumental vocals title",
  upscale: "to model",
  expand: "ratio",
  add: "title group into",
  note: "file title group into",
  write: "file",
  move: "to gap right-of left-of below above",
  arrange: "as cols gap",
  tidy: "as gap",
  group: "name",
  spent: "since",
  models: "fresh",
  split: "rows cols",
  angles: "angles",
  relight: "preset",
  layers: "count",
  lipsync: "with",
  motion: "with",
  soundtrack: "voice",
  breakdown: "layout",
  character: "name subject style description",
  cut: "into start",
  stage: "add into title cast",
  shoot: "shots",
  do: "input",
  sync: "watch every message"
};
function validateArgs(a) {
  const localFlags = (COMMAND_FLAGS[a.cmd] ?? "").split(" ");
  for (const [name, values] of a.flags) {
    if (!GLOBAL_FLAGS.has(name) && !localFlags.includes(name))
      throw new CliError(`\`${a.cmd}\` does not accept --${name}. See \`${a.cmd} --help\`.`, "INVALID_PARAM");
    if (BOOLEAN_FLAGS.has(name) && values.some((value) => value !== "true" && value !== "false"))
      throw new CliError(`--${name} is a boolean flag.`, "INVALID_PARAM");
  }
  const seconds = num(a, "timeout");
  if (seconds !== void 0 && (seconds <= 0 || seconds * 1e3 > 2147483647))
    throw new CliError(
      "--timeout must be a positive number of seconds within the system timer limit.",
      "INVALID_PARAM"
    );
  if (a.cmd === "speech" && flag(a, "voice") === "true")
    throw new CliError("--voice requires a voice id for speech.", "INVALID_PARAM");
}
var RENAMED = {
  "create-canvas": "new",
  gen: "image / video / text",
  submit: "image / video / text",
  "submit-batch": 'image "p1" "p2" … (one call, one group)',
  "read-db": "look / read",
  "list-models": "models",
  upload: "add (puts it on the canvas) or --ref <file>",
  "delete-many": "delete",
  "clean-failed": "delete <card…>",
  recall: "canvases <search> + look"
};
var PREVIEWS = /* @__PURE__ */ new Set([
  "image",
  "edit",
  "vary",
  "retry",
  "video",
  "text",
  "speech",
  "music",
  "upscale",
  "cutout",
  "expand",
  "add",
  "note",
  "delete",
  "sync",
  "split",
  "angles",
  "relight",
  "layers",
  "vectorize",
  "lipsync",
  "motion",
  "soundtrack",
  "breakdown",
  "character",
  "stage",
  "shoot"
]);
var READS = /* @__PURE__ */ new Set([
  "whoami",
  "status",
  "credits",
  "tools",
  "canvases",
  "list",
  "look",
  "read",
  "models",
  "spent",
  "wait"
]);
async function main() {
  const a = parseArgs(process.argv.slice(2));
  mode.json = has(a, "json");
  mode.quiet = has(a, "quiet") || mode.json;
  mode.dryRun = has(a, "dry-run");
  if (mode.dryRun && COMMANDS[a.cmd]) {
    if (!PREVIEWS.has(a.cmd) && !READS.has(a.cmd))
      throw new CliError(
        `\`${a.cmd}\` has no dry run: it changes things when it runs. Leave out --dry-run (\`look\` shows the canvas as it is).`,
        "INVALID_PARAM"
      );
    forbidWrites();
  }
  if (a.cmd === "help") return void process.stdout.write(HELP);
  if (has(a, "help")) {
    const named2 = new RegExp(`(^|[\\s·(])${a.cmd}\\b`);
    const lines = [];
    let carrying = false;
    for (const line of HELP.split("\n")) {
      carrying = named2.test(line) || carrying && /^ {13,}\S|^ {12}\(/.test(line);
      if (carrying) lines.push(line);
    }
    return void process.stdout.write(`${lines.join("\n") || HELP}

${HELP.slice(HELP.indexOf("Placement"))}`);
  }
  const run = COMMANDS[a.cmd];
  if (!run) {
    const moved = RENAMED[a.cmd];
    throw new CliError(
      moved ? `\`${a.cmd}\` is now: ${moved}. See \`help\`.` : `Unknown command "${a.cmd}". See \`help\`.`,
      "INVALID_PARAM"
    );
  }
  validateArgs(a);
  await run(a);
}
main().catch((e) => {
  const older = needsNewerNode(e);
  const err = e instanceof CliError ? e : older ? new CliError(older, "UNSUPPORTED") : new CliError(e instanceof Error ? e.message : String(e), "ERROR");
  process.stdout.write(
    `${JSON.stringify({ error: err.code, message: err.message, ...err.data && typeof err.data === "object" && !Array.isArray(err.data) && Object.keys(err.data).length < 8 ? { data: err.data } : {} })}
`
  );
  process.exit(1);
});
