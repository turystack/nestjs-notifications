import { describe, expect, it } from 'vitest'

import { resolveTestingLocale } from '@/testing.locale.js'

const supported = [
	'en',
	'pt-BR',
	'es-ES',
]

describe('resolveTestingLocale', () => {
	it.each([
		[
			'PT_br',
			'pt-BR',
		],
		[
			'es-ES-valencia',
			'es-ES',
		],
		[
			'pt-PT',
			'pt-BR',
		],
		[
			'fr;q=0.9, es;q=0.4, pt;q=0.8',
			'pt-BR',
		],
		[
			'es;q=0.5, pt;q=0.5',
			'es-ES',
		],
	])('reads %j as %s', (locale, expected) => {
		expect(resolveTestingLocale(locale, supported, 'en')).toBe(expected)
	})

	it.each([
		null,
		undefined,
		'',
		'*',
		' , ;q=1',
		'fr, de',
		'pt;q=0',
		'pt;q=2',
		'pt;q=high',
		'pt;q=0.5;q=0.9',
	])('falls back for %j', (locale) => {
		expect(resolveTestingLocale(locale, supported, 'es-ES')).toBe('es-ES')
	})

	it('ignores a parameter that is no weight', () => {
		expect(
			resolveTestingLocale('fr;level=1, pt;level=1;q=0.3', supported, 'en'),
		).toBe('pt-BR')
	})
})
