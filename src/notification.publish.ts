import type { PublisherService } from '@turystack/nestjs-events/publisher'

import {
	type NotificationRequest,
	NotificationRequested,
} from '@/notification.event.js'

import { requestIdentifier } from '@/delivery/delivery.key.js'

/** Publishes a request as `NotificationRequested`, keyed by its topic and fact. */
export function requestPublisher(
	publisher: PublisherService,
): (request: NotificationRequest) => void {
	return (request) =>
		publisher.publish(NotificationRequested, {
			...request,
			fact_identifier: request.identifier,
			identifier: requestIdentifier(request.topic, request.identifier),
		})
}
