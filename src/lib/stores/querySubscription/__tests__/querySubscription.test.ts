import { render } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { describe, expect, it, vi } from 'vitest';

import type { TokenOrProjectIdOptions } from 'datocms-listen';

import type { QuerySubscriptionOptions, querySubscription } from '../../..';

import Subscriber from './__fixtures__/Subscriber.svelte';

type Credentials = TokenOrProjectIdOptions;

// Mounts a component that uses the store with these credentials, and gives
// the headers of the registration request. The fetcher keeps the request
// open, thus the store sends no other request.
const registrationHeaders = async (credentials: Credentials) => {
	const fetcher = vi.fn(
		(_input: RequestInfo, _init?: RequestInit) => new Promise<Response>(() => {})
	);

	const { unmount } = render(Subscriber, {
		props: {
			options: {
				query: '{ allBlogPosts(first: 1) { title } }',
				fetcher,
				...credentials
			}
		}
	});

	await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));

	unmount();

	return fetcher.mock.calls[0][1]?.headers;
};

describe('querySubscription', () => {
	describe('the headers of the registration request', () => {
		it('with only a token: sends the Authorization header and no X-Site-Id', async () => {
			expect(await registrationHeaders({ token: 'XXX' })).toStrictEqual({
				Accept: 'application/json',
				Authorization: 'Bearer XXX'
			});
		});

		it('with only a project ID: sends X-Site-Id and no Authorization header', async () => {
			expect(await registrationHeaders({ projectId: '12345' })).toStrictEqual({
				Accept: 'application/json',
				'X-Site-Id': '12345'
			});
		});

		it('with a token and a project ID: sends the two headers', async () => {
			expect(await registrationHeaders({ token: 'XXX', projectId: '12345' })).toStrictEqual({
				Accept: 'application/json',
				Authorization: 'Bearer XXX',
				'X-Site-Id': '12345'
			});
		});
	});

	describe('with no token and no project ID', () => {
		it('emits the closed status and an error, and sends no request', async () => {
			const fetcher = vi.fn(
				(_input: RequestInfo, _init?: RequestInit) => new Promise<Response>(() => {})
			);
			let store: ReturnType<typeof querySubscription> | undefined;

			const { unmount } = render(Subscriber, {
				props: {
					// The types refuse options with no token and no project ID.
					options: {
						query: '{ allBlogPosts(first: 1) { title } }',
						fetcher
					} as unknown as QuerySubscriptionOptions<unknown, unknown>,
					onStore: (value: ReturnType<typeof querySubscription>) => {
						store = value;
					}
				}
			});

			await vi.waitFor(() => expect(get(store!).status).toBe('closed'));

			expect(fetcher).not.toHaveBeenCalled();
			expect(get(store!)).toStrictEqual({
				status: 'closed',
				data: null,
				error: {
					code: 'SUBSCRIPTION_NOT_STARTED',
					message: expect.stringContaining('`projectId`'),
					fatal: true
				}
			});

			unmount();
		});
	});
});

// `svelte-check` checks these values: a line below `@ts-expect-error` must
// have a type error.
describe('the types of the options', () => {
	const query = '{ allBlogPosts(first: 1) { title } }';

	it('compile', () => {
		const accepted: QuerySubscriptionOptions<unknown, unknown>[] = [
			{ query, token: 'XXX' },
			{ query, projectId: '12345' },
			{ query, token: 'XXX', projectId: '12345' },
			{ enabled: false },
			{ enabled: false, query },
			{ query, token: 'XXX', includeDrafts: true, contentLink: 'v1' },
			{ query, projectId: '12345', includeDrafts: false }
		];

		const refused: QuerySubscriptionOptions<unknown, unknown>[] = [
			// @ts-expect-error no token and no project ID
			{ query },
			// @ts-expect-error no token and no project ID
			{ query, includeDrafts: true },
			// @ts-expect-error draft records need a token
			{ query, projectId: '12345', includeDrafts: true },
			// @ts-expect-error Content Link needs a token
			{ query, projectId: '12345', contentLink: 'v1' }
		];

		expect(accepted).toHaveLength(7);
		expect(refused).toHaveLength(4);
	});
});
