import { z } from 'zod'

type Shape = Readonly<Record<string, z.ZodType>>

/** The keys something carries, and the ones that are never missing. */
export type CarriedKeys = {
	keys: string[]
	required: string[]
}

/** The fields of an object schema; none for any other. */
export function shapeOf(schema: unknown): Shape {
	return (
		(
			schema as {
				shape?: Shape
			}
		).shape ?? {}
	)
}

export function carriedKeysOf(shape: Shape): CarriedKeys {
	const keys = Object.keys(shape).sort()

	return {
		keys,
		required: keys.filter((key) => !shape[key]?.isOptional()),
	}
}

/** What a schema accepts, its name, description and example left out. */
function typeOf(schema: z.ZodType) {
	return z.toJSONSchema(schema, {
		metadata: z.registry(),
		unrepresentable: 'any',
	})
}

function withoutNull(schema: z.ZodType): z.ZodType {
	return schema instanceof z.ZodNullable
		? (schema.unwrap() as z.ZodType)
		: schema
}

/** One type that takes the value of every shape: theirs when it is one, else text, else anything. */
function sharedSchemaOf(
	schemas: readonly z.ZodType[],
	description: string | undefined,
): z.ZodType {
	const bases = new Map(
		schemas
			.map(withoutNull)
			.filter((schema) => !(schema instanceof z.ZodNull))
			.map((schema) => [
				JSON.stringify(typeOf(schema)),
				schema,
			]),
	)
	const [first] = bases.values()
	const isText = [
		...bases.values(),
	].every((schema) => typeOf(schema).type === 'string')
	const { id: _id, ...metadata } = {
		...schemas[0]?.meta(),
		...(description && {
			description,
		}),
	}

	// `unknown` takes null already; wrapping it would publish an empty branch.
	if (!first || (bases.size > 1 && !isText)) {
		return z.unknown().optional().meta(metadata)
	}

	const base = bases.size === 1 ? first : z.string()
	const isNullable = schemas.some((schema) => schema.safeParse(null).success)

	return (isNullable ? base.nullable() : base).optional().meta(metadata)
}

/** The keys of every shape in one object, each optional. */
export function sharedShapeOf(
	shapes: readonly Shape[],
	descriptions: Readonly<Record<string, string>>,
): Record<string, z.ZodType> {
	const keys = [
		...new Set(shapes.flatMap((shape) => Object.keys(shape))),
	].sort()

	return Object.fromEntries(
		keys.map((key) => [
			key,
			sharedSchemaOf(
				shapes.flatMap((shape) => shape[key] ?? []),
				descriptions[key],
			),
		]),
	)
}
