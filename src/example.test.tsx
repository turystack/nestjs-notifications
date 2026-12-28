import { Test } from '@nestjs/testing'
import { I18nModule, I18nService } from '@turystack/nestjs-i18n'
import { describe, expect, it } from 'vitest'

import {
	exampleLocales,
	inviteExampleEmail,
	inviteExampleProperties,
} from '@/example.fixture.js'
import { en, ptBr } from '@/templates.fixture.js'
import { createNotificationsTestingModule } from '@/testing.js'

/**
 * The showcase previews `example/invite.<locale>.html`. This test is what
 * writes those files: `vitest run -u src/example.test.tsx` renders the example
 * through `ChannelService.render` with the app's strict `I18nService`, as
 * production does, and a plain run fails while a file differs from what the
 * lib renders now. The showcase copies them with `pnpm examples:write`.
 */
describe('the showcase example', () => {
	it.each(exampleLocales)(
		'example/invite.%s.html is what ChannelService.render returns',
		async (locale) => {
			const i18nRef = await Test.createTestingModule({
				imports: [
					I18nModule.forRoot({
						fallback: 'en',
						locales: [
							...exampleLocales,
						],
						messages: {
							en,
							'pt-BR': ptBr,
						},
					}),
				],
			}).compile()
			const i18n = i18nRef.get(I18nService)
			const email = createNotificationsTestingModule({
				locales: [
					...exampleLocales,
				],
				templates: [
					inviteExampleEmail,
				],
				translator: (resolved, options) => i18n.get(resolved, options),
			})

			const rendered = await email.channels.render(
				inviteExampleEmail,
				inviteExampleProperties,
				locale,
			)

			expect(rendered.html).toContain(inviteExampleProperties.inviterName)
			expect(rendered.html).toContain(`lang="${locale}"`)
			await expect(rendered.html).toMatchFileSnapshot(
				`../example/invite.${locale}.html`,
			)
		},
	)
})
