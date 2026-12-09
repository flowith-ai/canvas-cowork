/**
 * A picture card that keeps its layers (拆图层, `card_tool { tool: "layers" }`): the card's picture is the flattened
 * stack, and the card keeps the layers it was flattened from (hypergpt-frontend features/layered-picture/layer-doc.ts,
 * version 1). `save --layers` downloads them with where each sits, so an agent can recompose them in code.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { obj, str } from "./desk.ts";
import { download } from "./media.ts";

export interface PictureLayer {
	url: string;
	name: string;
	/** The layer file's own pixel size. */
	width: number;
	height: number;
	visible: boolean;
	/** 0–1. */
	opacity: number;
	/** Where the layer's centre sits on the picture, in the picture's pixels. */
	x: number;
	y: number;
	/** Picture pixels per layer pixel. */
	scale: number;
	/** Degrees, clockwise. */
	rotation?: number;
	/** The bottom, opaque layer a split starts with. */
	background?: boolean;
}

export interface LayerDoc {
	/** The picture's pixel size: the layers are drawn on it. */
	width: number;
	height: number;
	/** Bottom to top, as they are drawn. */
	layers: PictureLayer[];
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const positive = (v: unknown): v is number => finite(v) && v > 0;

/** The picture a card shows, as the canvas reads it: `imageURL` (its last, when a list) before `value`. */
const pictureOf = (data: Record<string, unknown>) => {
	const pick = (v: unknown) => str(Array.isArray(v) ? v[v.length - 1] : v)?.trim() ?? "";
	return pick(data.imageURL) || pick(data.value);
};

function layerOf(value: unknown): PictureLayer | undefined {
	const l = obj(value);
	const url = str(l?.url);
	if (!l || !url || !/^https?:/.test(url)) return undefined;
	if (!positive(l.width) || !positive(l.height) || !finite(l.x) || !finite(l.y) || !positive(l.scale)) return undefined;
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
		...(finite(l.rotation) && l.rotation !== 0 ? { rotation: l.rotation } : {}),
		...(l.background === true ? { background: true } : {}),
	};
}

/**
 * The card's layers, when it keeps them and they still make the picture it shows (a card whose picture changed some
 * other way, a take switched back or a rerun, no longer shows them): undefined otherwise.
 */
export function layersOf(data: Record<string, unknown>): LayerDoc | undefined {
	const doc = obj(data.layers);
	if (doc?.version !== 1 || !positive(doc.width) || !positive(doc.height) || !Array.isArray(doc.layers))
		return undefined;
	const layers = doc.layers.map(layerOf);
	if (!layers.length || layers.some((l) => !l)) return undefined;
	if (str(doc.composite) !== pictureOf(data)) return undefined;
	return { width: Math.round(doc.width), height: Math.round(doc.height), layers: layers as PictureLayer[] };
}

/** How layers.json says to draw them, for whoever recomposes the picture. */
export const DRAW =
	"Bottom to top on a width × height picture: each visible layer at its opacity, its centre at (x, y), scaled by scale (picture pixels per layer pixel), turned by rotation degrees clockwise. A split's layers each cover the whole picture, so drawing them in order (alpha over) makes it again.";

const slug = (s: string) =>
	s
		.normalize("NFKC")
		.replace(/[^\p{L}\p{N}]+/gu, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 40);

/**
 * The layers downloaded into `dir` (`01-<name>.png`, bottom first) with `layers.json`: the picture's size, how to draw
 * them, and each layer's file and placement.
 */
export async function saveLayers(doc: LayerDoc, dir: string, card: { ref: string; title?: string; picture?: string }) {
	const folder = resolve(dir);
	mkdirSync(folder, { recursive: true });
	const pad = Math.max(2, String(doc.layers.length).length);
	const files = await Promise.all(
		doc.layers.map(async (layer, i) => {
			const ext = /\.(png|webp|jpe?g)(\?|$)/i.exec(layer.url)?.[1]?.toLowerCase() ?? "png";
			const name = `${String(i + 1).padStart(pad, "0")}${slug(layer.name) ? `-${slug(layer.name)}` : layer.background ? "-background" : ""}.${ext}`;
			await download(layer.url, join(folder, name));
			return name;
		}),
	);
	const file = join(folder, "layers.json");
	writeFileSync(
		file,
		`${JSON.stringify(
			{
				card: card.ref,
				...(card.title ? { title: card.title } : {}),
				...(card.picture ? { picture: card.picture } : {}),
				width: doc.width,
				height: doc.height,
				draw: DRAW,
				layers: doc.layers.map((layer, i) => ({ file: files[i], ...layer })),
			},
			null,
			2,
		)}\n`,
	);
	return { dir: folder, json: file, files: files.map((name) => join(folder, name)) };
}
