import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { NotificationPayloadInvalidError } from '@/notifications.errors.js'

import { safeParse, safeSegment } from '@/topic/topic.parse.js'

describe('safeParse', () => {
	it('returns the parsed output', () => {
		expect(
			safeParse(
				'billing.due',
				z.object({
					amount: z.string().transform(Number),
				}),
				{
					amount: '41',
				},
			),
		).toEqual({
			amount: 41,
		})
	})

	it('names the failing paths, never the values', () => {
		let thrown: unknown

		try {
			safeParse(
				'billing.due',
				z.object({
					seats: z.record(z.string(), z.number()),
					tags: z.array(z.string()),
				}),
				{
					seats: {
						'ana@acme.com': 'x',
					},
					tags: [
						1,
					],
				},
			)
		} catch (error) {
			thrown = error
		}

		expect(thrown).toBeInstanceOf(NotificationPayloadInvalidError)
		expect(thrown).toMatchObject({
			paths: [
				'seats.*',
				'tags.0',
			],
			topic: 'billing.due',
		})
		expect(JSON.stringify(thrown)).not.toContain('ana@acme.com')
	})

	it('names the root when the value is not an object', () => {
		expect(() => safeParse('billing.due', z.object({}), null)).toThrow(
			expect.objectContaining({
				paths: [
					'(root)',
				],
			}),
		)
	})

	it('keeps only the name of what a refine threw', () => {
		const schema = z.string().refine((value) => {
			throw new RangeError(`bad ${value}`)
		})

		expect(() => safeParse('iam.code', schema, '482913')).toThrow(
			expect.objectContaining({
				cause: 'RangeError',
				paths: [],
			}),
		)
		expect(() =>
			safeParse(
				'iam.code',
				z.string().refine(() => {
					throw 'plain'
				}),
				'x',
			),
		).toThrow(
			expect.objectContaining({
				cause: 'Error',
			}),
		)
	})
})

describe('safeSegment', () => {
	it('keeps identifiers and indexes, and masks anything else', () => {
		expect(safeSegment('gear_name')).toBe('gear_name')
		expect(safeSegment(3)).toBe('3')
		expect(safeSegment('a b')).toBe('*')
		expect(safeSegment(Symbol('s'))).toBe('*')
	})
})
