import { stripVTControlCharacters } from 'node:util'

import type { ArgumentsHost } from '@nestjs/common'
import {
	AppError,
	BadGatewayError,
	InternalServerError,
} from '@turystack/exceptions'
import { AppErrorTransform } from '@turystack/nestjs-server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
	NotificationDeliveryBusyError,
	NotificationI18nMissingError,
	NotificationLocaleRequiredError,
	NotificationPayloadInvalidError,
	NotificationPropertiesInvalidError,
	NotificationPublisherMissingError,
	NotificationRecipientInvalidError,
	NotificationRecipientRequiredError,
	NotificationRecipientsInvalidError,
	NotificationRecipientsUnavailableError,
	NotificationRenderError,
	NotificationTemplateUnknownError,
	NotificationTopicUnknownError,
	NotificationTransportError,
} from '@/notifications.errors.js'

const cases = [
	{
		Category: InternalServerError,
		code: 'notifications.template_unknown',
		error: new NotificationTemplateUnknownError('email', 'iam.invite'),
		message: 'The message template is not registered.',
		statusCode: 500,
	},
	{
		Category: InternalServerError,
		code: 'notifications.locale_required',
		error: new NotificationLocaleRequiredError('email', 'iam.invite'),
		message: 'The message needs a locale.',
		statusCode: 500,
	},
	{
		Category: InternalServerError,
		code: 'notifications.recipient_required',
		error: new NotificationRecipientRequiredError('email', 'iam.invite'),
		message: 'The message needs a recipient.',
		statusCode: 500,
	},
	{
		Category: InternalServerError,
		code: 'notifications.properties_invalid',
		error: new NotificationPropertiesInvalidError('email', 'iam.invite', [
			'amount',
		]),
		message: 'The message data is invalid.',
		statusCode: 500,
	},
	{
		Category: InternalServerError,
		code: 'notifications.render_failed',
		error: new NotificationRenderError(
			'email',
			'iam.invite',
			'I18nMessageFailedError',
		),
		message: 'The message could not be rendered.',
		statusCode: 500,
	},
	{
		Category: BadGatewayError,
		code: 'notifications.transport_failed',
		error: new NotificationTransportError(
			'email',
			'iam.invite',
			'ses',
			'MessageRejected',
		),
		message: 'The message could not be delivered.',
		statusCode: 502,
	},
	{
		Category: InternalServerError,
		code: 'notifications.i18n_missing',
		error: new NotificationI18nMissingError('email', 'iam.invite'),
		message: 'The message has no translations configured.',
		statusCode: 500,
	},
]

/** The errors of a notification as a whole: they name the topic. */
const topicCases = [
	{
		code: 'notifications.topic_unknown',
		error: new NotificationTopicUnknownError('custody.stay_received'),
		message: 'The notification topic is not registered.',
	},
	{
		code: 'notifications.payload_invalid',
		error: new NotificationPayloadInvalidError('custody.stay_received', [
			'gear_name',
		]),
		message: 'The notification data is invalid.',
	},
	{
		code: 'notifications.recipients_invalid',
		error: new NotificationRecipientsInvalidError(
			'custody.stay_received',
			'email',
		),
		message: 'The notification recipients are invalid.',
	},
	{
		code: 'notifications.recipients_unavailable',
		error: new NotificationRecipientsUnavailableError('custody.stay_received'),
		message: 'The notification recipients cannot be resolved in this process.',
	},
	{
		code: 'notifications.publisher_missing',
		error: new NotificationPublisherMissingError('custody.stay_received'),
		message: 'The notification cannot be queued in this process.',
	},
]

describe('notification errors', () => {
	it.each(cases)(
		'$code carries its code, a human message and its category status',
		({ Category, code, error, message, statusCode }) => {
			expect(error).toBeInstanceOf(AppError)
			expect(error).toBeInstanceOf(Category)
			expect(error.code).toBe(code)
			expect(error.message).toBe(message)
			expect(error.statusCode).toBe(statusCode)
			expect(error.metadata).toBeUndefined()
			expect(error.channel).toBe('email')
			expect(error.template).toBe('iam.invite')
		},
	)

	it.each(topicCases)(
		'$code names the topic, with a human message, HTTP 500',
		({ code, error, message }) => {
			expect(error).toBeInstanceOf(InternalServerError)
			expect(error.code).toBe(code)
			expect(error.message).toBe(message)
			expect(error.statusCode).toBe(500)
			expect(error.metadata).toBeUndefined()
			expect(error.topic).toBe('custody.stay_received')
		},
	)

	it('keeps the failing paths and the reason, never a value', () => {
		const invalid = new NotificationPayloadInvalidError(
			'custody.stay_received',
			[],
			'RangeError',
		)

		expect(invalid.paths).toEqual([])
		expect(invalid.cause).toBe('RangeError')
		expect(
			new NotificationRecipientsInvalidError('custody.stay_received', 'email')
				.reason,
		).toBe('email')
	})

	it('notifications.delivery_busy names the channel and the key', () => {
		const error = new NotificationDeliveryBusyError(
			'push',
			'push:chat.message_received:push-device-1:msg_1',
		)

		expect(error).toBeInstanceOf(InternalServerError)
		expect(error.code).toBe('notifications.delivery_busy')
		expect(error.channel).toBe('push')
		expect(error.key).toBe('push:chat.message_received:push-device-1:msg_1')
	})

	it('keeps a wrapped error as its name, never the error itself', () => {
		expect(
			new NotificationRenderError(
				'email',
				'iam.invite',
				'I18nMessageFailedError',
			).cause,
		).toBe('I18nMessageFailedError')
	})
})

/**
 * What the real `AppErrorTransform` of `@turystack/nestjs-server` answers
 * for `error`, and what Nest's logger wrote while it did.
 */
function answer(error: Error): {
	body: Record<string, unknown>
	log: string
} {
	const written: string[] = []
	const capture = (chunk: unknown) => {
		written.push(String(chunk))

		return true
	}
	vi.spyOn(process.stdout, 'write').mockImplementation(capture)
	vi.spyOn(process.stderr, 'write').mockImplementation(capture)

	const response = {
		headersSent: false,
		json: vi.fn(),
		status: vi.fn(),
	}
	response.status.mockReturnValue(response)
	const host = {
		switchToHttp: () => ({
			getResponse: () => response,
		}),
	} as unknown as ArgumentsHost

	new AppErrorTransform().catch(error, host)
	vi.restoreAllMocks()

	return {
		body: response.json.mock.calls[0]?.[0] as Record<string, unknown>,
		log: stripVTControlCharacters(written.join('')),
	}
}

describe('notification errors in the API body', () => {
	afterEach(() => {
		vi.restoreAllMocks()
	})

	it.each(cases)(
		'$code answers code, message and status — the template only in the log',
		({ code, error, message, statusCode }) => {
			const { body, log } = answer(error)

			expect(body).toEqual({
				code,
				message,
				status_code: statusCode,
			})
			expect(body).not.toHaveProperty('statusCode')
			expect(JSON.stringify(body)).not.toContain('iam.invite')
			expect(log).toMatch(/template['"]?: ['"]iam\.invite['"]/)
		},
	)

	it('keeps the transport and the cause out of the body', () => {
		const { body, log } = answer(
			new NotificationTransportError(
				'email',
				'iam.invite',
				'ses',
				'MessageRejected',
			),
		)

		expect(JSON.stringify(body)).not.toMatch(/ses|MessageRejected/)
		expect(log).toContain('MessageRejected')
	})
})
