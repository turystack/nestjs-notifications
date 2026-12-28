import { createPrivateKey, type KeyObject, sign } from 'node:crypto'

/** `value` as base64url without padding — JWT's encoding (RFC 7515). */
export function base64Url(value: Buffer | string): string {
	return Buffer.from(value).toString('base64url')
}

/**
 * A PEM private key as written in an environment variable: the real line
 * breaks, or `\n` escaped on one line (how a `.p8` or a service account's
 * `private_key` usually lands in a secret).
 *
 * @throws {Error} when it is no private key — named by `what`, never
 * echoing the key.
 */
export function privateKeyOf(pem: string, what: string): KeyObject {
	try {
		return createPrivateKey(pem.replaceAll('\\n', '\n'))
	} catch {
		throw new Error(`[push] ${what} is no PEM private key`)
	}
}

/**
 * A signed JWT: `ES256` with the signature as JOSE wants it (r‖s, 64
 * bytes — `ieee-p1363`, not DER), or `RS256`.
 */
export function signJwt(
	algorithm: 'ES256' | 'RS256',
	header: Record<string, unknown>,
	claims: Record<string, unknown>,
	key: KeyObject,
): string {
	const signingInput = `${base64Url(
		JSON.stringify({
			alg: algorithm,
			...header,
		}),
	)}.${base64Url(JSON.stringify(claims))}`
	const signature = sign(
		'sha256',
		Buffer.from(signingInput),
		algorithm === 'ES256'
			? {
					dsaEncoding: 'ieee-p1363',
					key,
				}
			: key,
	)

	return `${signingInput}.${base64Url(signature)}`
}
