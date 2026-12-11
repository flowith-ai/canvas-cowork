/**
 * The code login's way back from the browser: a mailbox on Flowith's worker (flo-workers routers/cli-login), over plain
 * HTTP. The connect page leaves the session there sealed to this process's one-time key; the CLI polls for it, opens it
 * and leaves its proof that it did. The worker can read neither. It replaced the Supabase Realtime topic
 * `cli-login:<code>` in 2.5.0, once Flowith stopped keeping public Realtime topics.
 */

/** What the page leaves: a sealed session, or a refusal. Read as untrusted input. */
export type RelayMessage = { type?: unknown; epk?: unknown; iv?: unknown; ct?: unknown };

export type RelayPoll =
	| { kind: "message"; message: RelayMessage }
	| { kind: "none" }
	/** Worth asking again: no network, the worker busy or down, or too many polls from this address. */
	| { kind: "retry"; why: string; afterMs?: number }
	/** Never worth asking again: this worker has no mailbox (an older worker), or it refused the code. */
	| { kind: "refused"; why: string };

/** One call of the mailbox. Throws on no answer at all (offline, a timeout). */
const post = (worker: string, path: string, body: unknown) =>
	fetch(`${worker}/cli-login/${path}`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(15_000),
	});

const field = (v: unknown, key: string): unknown =>
	v && typeof v === "object" ? (v as Record<string, unknown>)[key] : undefined;

/** Whether the page has answered this login yet. */
export async function pollMessage(worker: string, code: string): Promise<RelayPoll> {
	let resp: Response;
	try {
		resp = await post(worker, "message/poll", { code });
	} catch (e) {
		return { kind: "retry", why: (e as Error).message || "network error" };
	}
	const body: unknown = await resp.json().catch(() => undefined);
	if (resp.ok) {
		const message = field(body, "message");
		return message && typeof message === "object" ? { kind: "message", message } : { kind: "none" };
	}
	if (resp.status === 429 || resp.status >= 500)
		return {
			kind: "retry",
			why: `HTTP ${resp.status}`,
			afterMs: (Number(resp.headers.get("retry-after")) || 0) * 1000,
		};
	return {
		kind: "refused",
		why: `HTTP ${resp.status}${typeof field(body, "error") === "string" ? ` ${field(body, "error")}` : ""}`,
	};
}

/**
 * Leaves this CLI's acknowledgement, the same one each try (a different one is refused once one is in). Whether it
 * got there: the page shows the agent connected only when it did.
 */
export async function sendAck(worker: string, code: string, ack: unknown, tries = 4): Promise<boolean> {
	for (let attempt = 0; attempt < tries; attempt++) {
		if (attempt) await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
		const resp = await post(worker, "ack", { code, ack }).catch(() => null);
		if (resp?.ok) return true;
		if (resp && resp.status !== 429 && resp.status < 500) return false;
	}
	return false;
}

// ---------- the sealed login (ECDH P-256 + AES-GCM, the browser's cli-handshake.ts sealForCli) ----------

export const b64url = (bytes: ArrayBuffer | Uint8Array) =>
	Buffer.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).toString("base64url");
const fromB64url = (text: string) => new Uint8Array(Buffer.from(text, "base64url"));

export async function loginKeys() {
	const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
	const publicKey = b64url(await crypto.subtle.exportKey("raw", pair.publicKey));
	return { privateKey: pair.privateKey, publicKey };
}

/** Opens the browser's sealed session; also returns the shared key, which signs the acknowledgement. */
export async function openSealed(
	privateKey: CryptoKey,
	code: string,
	sealed: { epk: string; iv: string; ct: string },
): Promise<{ message: unknown; key: CryptoKey }> {
	const sender = await crypto.subtle.importKey(
		"raw",
		fromB64url(sealed.epk),
		{ name: "ECDH", namedCurve: "P-256" },
		false,
		[],
	);
	// HKDF-SHA-256 over the ECDH secret, bound to this login's code (the page's cli-handshake.ts relayKey).
	const material = await crypto.subtle.importKey(
		"raw",
		await crypto.subtle.deriveBits({ name: "ECDH", public: sender }, privateKey, 256),
		"HKDF",
		false,
		["deriveKey"],
	);
	const key = await crypto.subtle.deriveKey(
		{
			name: "HKDF",
			hash: "SHA-256",
			salt: new Uint8Array(0),
			info: new TextEncoder().encode(`flowith-cli-login:${code}`),
		},
		material,
		{ name: "AES-GCM", length: 256 },
		false,
		["encrypt", "decrypt"],
	);
	const plain = await crypto.subtle.decrypt(
		{ name: "AES-GCM", iv: fromB64url(sealed.iv), additionalData: new TextEncoder().encode(code) },
		key,
		fromB64url(sealed.ct),
	);
	return { message: JSON.parse(new TextDecoder().decode(plain)), key };
}

/** "ack:<nonce>" under the shared key: the page believes the login only when this CLI really opened it. */
export async function ackProof(key: CryptoKey, code: string, nonce: string) {
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const ct = await crypto.subtle.encrypt(
		{ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(`${code}:ack`) },
		key,
		new TextEncoder().encode(`ack:${nonce}`),
	);
	return { iv: b64url(iv), ct: b64url(ct) };
}

/** A one-time login code in letters and digits that don't look alike; its first six are what the user types. */
export function loginCode(length = 24) {
	const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
	return Array.from(crypto.getRandomValues(new Uint8Array(length)), (b) => alphabet[b % alphabet.length]).join("");
}

// ---------- the agent key (canvas operations, hypergpt-frontend canvas-bot/agent-keys.ts) ----------

const aesKey = (key: string) =>
	crypto.subtle.importKey("raw", fromB64url(key), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);

export async function sealWith(key: string, context: string, message: unknown) {
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const ct = await crypto.subtle.encrypt(
		{ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(context) },
		await aesKey(key),
		new TextEncoder().encode(JSON.stringify(message)),
	);
	return { iv: b64url(iv), ct: b64url(ct) };
}

export async function openWith<T>(
	key: string,
	context: string,
	sealed: { iv?: string; ct?: string } | undefined,
): Promise<T | null> {
	if (!sealed?.iv || !sealed.ct) return null;
	try {
		const plain = await crypto.subtle.decrypt(
			{ name: "AES-GCM", iv: fromB64url(sealed.iv), additionalData: new TextEncoder().encode(context) },
			await aesKey(key),
			fromB64url(sealed.ct),
		);
		return JSON.parse(new TextDecoder().decode(plain)) as T;
	} catch {
		return null;
	}
}

/** What the browser shows on its connect page for this code (cli-handshake.ts cliVerificationCode). */
export const verificationCode = (code: string) => {
	const head = code
		.replace(/[^A-Za-z0-9]/g, "")
		.slice(0, 6)
		.toUpperCase();
	return `${head.slice(0, 3)}-${head.slice(3)}`;
};
