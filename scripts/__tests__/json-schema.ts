/**
 * The JSON Schema the hosted tools list (Zod's, draft 2020-12), checked as the server checks a call: the keywords its
 * input schemas use and nothing more. A test helper (the CLI has no runtime dependencies, and its tests need no
 * validator package for this): what a call fails on, each as `path: why`, empty when it passes.
 */

type Schema = Record<string, unknown>;

const typeOf = (value: unknown) =>
	value === null
		? "null"
		: Array.isArray(value)
			? "array"
			: typeof value === "number" && Number.isInteger(value)
				? "integer"
				: typeof value;

const FORMATS: Record<string, RegExp> = {
	uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
	uri: /^[a-z][a-z0-9+.-]*:/i,
	email: /^[^\s@]+@[^\s@]+$/,
};

export function schemaErrors(schema: unknown, value: unknown, path = "$"): string[] {
	if (schema === true || schema === undefined) return [];
	if (schema === false) return [`${path}: not allowed`];
	const s = schema as Schema;
	const errors: string[] = [];
	if (s.type !== undefined) {
		const types = (Array.isArray(s.type) ? s.type : [s.type]) as string[];
		const actual = typeOf(value);
		if (!types.some((t) => t === actual || (t === "number" && actual === "integer")))
			return [`${path}: expected ${types.join(" or ")}, got ${actual}`];
	}
	if (s.const !== undefined && JSON.stringify(s.const) !== JSON.stringify(value))
		errors.push(`${path}: expected ${JSON.stringify(s.const)}`);
	if (Array.isArray(s.enum) && !s.enum.some((option) => JSON.stringify(option) === JSON.stringify(value)))
		errors.push(`${path}: expected one of ${JSON.stringify(s.enum)}`);
	if (typeof value === "string") {
		if (typeof s.minLength === "number" && value.length < s.minLength)
			errors.push(`${path}: shorter than ${s.minLength}`);
		if (typeof s.maxLength === "number" && value.length > s.maxLength)
			errors.push(`${path}: longer than ${s.maxLength}`);
		if (typeof s.pattern === "string" && !new RegExp(s.pattern, "u").test(value))
			errors.push(`${path}: does not match ${s.pattern}`);
		const format = typeof s.format === "string" ? FORMATS[s.format] : undefined;
		if (format && !format.test(value)) errors.push(`${path}: not a ${s.format}`);
	}
	if (typeof value === "number") {
		if (typeof s.minimum === "number" && value < s.minimum) errors.push(`${path}: below ${s.minimum}`);
		if (typeof s.maximum === "number" && value > s.maximum) errors.push(`${path}: above ${s.maximum}`);
		if (typeof s.exclusiveMinimum === "number" && value <= s.exclusiveMinimum)
			errors.push(`${path}: not above ${s.exclusiveMinimum}`);
		if (typeof s.exclusiveMaximum === "number" && value >= s.exclusiveMaximum)
			errors.push(`${path}: not below ${s.exclusiveMaximum}`);
	}
	if (Array.isArray(value)) {
		if (typeof s.minItems === "number" && value.length < s.minItems)
			errors.push(`${path}: fewer than ${s.minItems} items`);
		if (typeof s.maxItems === "number" && value.length > s.maxItems)
			errors.push(`${path}: more than ${s.maxItems} items`);
		if (s.items !== undefined)
			for (const [i, item] of value.entries()) errors.push(...schemaErrors(s.items, item, `${path}[${i}]`));
	}
	if (value && typeof value === "object" && !Array.isArray(value)) {
		const record = value as Record<string, unknown>;
		const properties = (s.properties ?? {}) as Record<string, unknown>;
		for (const key of (s.required ?? []) as string[]) if (!(key in record)) errors.push(`${path}.${key}: required`);
		for (const [key, inner] of Object.entries(record)) {
			if (key in properties) errors.push(...schemaErrors(properties[key], inner, `${path}.${key}`));
			else if (s.additionalProperties !== undefined)
				errors.push(...schemaErrors(s.additionalProperties, inner, `${path}.${key}`));
			if (s.propertyNames !== undefined) errors.push(...schemaErrors(s.propertyNames, key, `${path}{${key}}`));
		}
	}
	if (Array.isArray(s.anyOf) && !s.anyOf.some((option) => schemaErrors(option, value, path).length === 0))
		errors.push(
			`${path}: matches none of its ${s.anyOf.length} forms (${schemaErrors(s.anyOf[0], value, path)[0] ?? ""})`,
		);
	if (Array.isArray(s.oneOf)) {
		const matching = s.oneOf.filter((option) => schemaErrors(option, value, path).length === 0).length;
		if (matching !== 1) errors.push(`${path}: matches ${matching} of its ${s.oneOf.length} forms, not one`);
	}
	if (Array.isArray(s.allOf)) for (const part of s.allOf) errors.push(...schemaErrors(part, value, path));
	return errors;
}
