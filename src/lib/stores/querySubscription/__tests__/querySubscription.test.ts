import { render } from '@testing-library/svelte';
import type { ChannelCreationUrlOptions, ProjectIdOptions, TokenOptions } from 'datocms-listen';
import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { QuerySubscriptionOptions, Subscription, querySubscription } from '../../..';

import Subscriber from './__fixtures__/Subscriber.svelte';

type Store = ReturnType<typeof querySubscription>;

const query = '{ allBlogPosts(first: 1) { title } }';
const baseUrl = 'https://listen.example.com';
const channelCreationUrl = '/api/realtime-subscriptions';
const channelUrl = 'https://graphql-listen.datocms.com/channels/foo';

class MockEventSource {
	static readonly CLOSED = 2;
	static readonly CONNECTING = 0;
	static readonly OPEN = 1;

	static instances: MockEventSource[] = [];

	readyState = MockEventSource.OPEN;
	listeners: Record<string, (event: unknown) => void> = {};
	close = vi.fn(() => {
		this.readyState = MockEventSource.CLOSED;
	});

	constructor(public url: string) {
		MockEventSource.instances.push(this);
	}

	addEventListener(name: string, listener: (event: unknown) => void) {
		this.listeners[name] = listener;
	}

	emit(name: string, data?: unknown) {
		this.listeners[name]({ data: JSON.stringify(data) });
	}
}

const makeFetcher = (makeResponse: () => Response | Promise<Response>) =>
	vi.fn(async (_input: RequestInfo, _init?: RequestInit) => makeResponse());

const channelResponse = () =>
	new Response(JSON.stringify({ url: channelUrl }), {
		headers: { 'Content-Type': 'application/json' }
	});

// Mounts a component that uses the store with these credentials.
const subscribe = (
	credentials: ChannelCreationUrlOptions | TokenOptions | ProjectIdOptions,
	otherOptions: { enabled: false } | { onError?: (event: MessageEvent) => void } = {},
	makeResponse: () => Response | Promise<Response> = channelResponse
) => {
	const fetcher = makeFetcher(makeResponse);
	let store: Store | undefined;

	const { unmount } = render(Subscriber, {
		props: {
			options: {
				query,
				fetcher,
				reconnectionPeriod: 1,
				eventSourceClass: MockEventSource as unknown as typeof window.EventSource,
				...credentials,
				...otherOptions
			},
			onStore: (value: Store) => {
				store = value;
			}
		}
	});

	return { fetcher, store: store as Store, unmount };
};

const nextTask = () => new Promise((resolve) => setTimeout(resolve));

// Waits until the store opens this number of channels, and gives the last one.
const nextEventSource = async (count: number) => {
	await vi.waitFor(() => expect(MockEventSource.instances).toHaveLength(count));

	return MockEventSource.instances[count - 1];
};

// Gives a list that receives the current state of the store, then each new one.
const recordStates = (store: Store) => {
	const states: Subscription<unknown>[] = [];
	store.subscribe((state) => states.push(state));

	return states;
};

describe('querySubscription', () => {
	beforeEach(() => {
		MockEventSource.instances = [];
	});

	it('with only a token: sends the token to DatoCMS', async () => {
		const { fetcher } = subscribe({ token: 'XXX' });

		await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));

		const [url, init] = fetcher.mock.calls[0];
		expect(url).toBe('https://graphql-listen.datocms.com');
		expect(init?.headers).toStrictEqual({
			Accept: 'application/json',
			Authorization: 'Bearer XXX'
		});
	});

	it('with a token and a base URL: sends the token to the base URL', async () => {
		const { fetcher } = subscribe({ token: 'XXX', baseUrl });

		await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));

		const [url, init] = fetcher.mock.calls[0];
		expect(url).toBe(baseUrl);
		expect(init?.headers).toHaveProperty('Authorization', 'Bearer XXX');
	});

	it('with a channel creation URL: sends only the query to the route', async () => {
		const { fetcher } = subscribe({ channelCreationUrl });

		await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));

		const [url, init] = fetcher.mock.calls[0];
		expect(url).toBe(channelCreationUrl);
		expect(init?.headers).toStrictEqual({ 'Content-Type': 'application/json' });
		expect(JSON.parse(init?.body as string)).toStrictEqual({ query });
	});

	it('with a channel creation URL: receives the updates of the channel', async () => {
		const { store, unmount } = subscribe({ channelCreationUrl });

		const eventSource = await nextEventSource(1);
		expect(eventSource.url).toBe(channelUrl);

		const data = { allBlogPosts: [{ title: 'Hello' }] };

		eventSource.emit('open');
		eventSource.emit('update', { response: { data } });

		expect(get(store)).toStrictEqual({ status: 'connected', error: null, data });

		// The store receives the function that closes the channel in a later task.
		await nextTask();

		unmount();

		expect(eventSource.close).toHaveBeenCalledTimes(1);
	});

	it('with only a project ID: sends X-Site-Id and no Authorization header', async () => {
		const { fetcher } = subscribe({ projectId: '12345' });

		await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));

		const [url, init] = fetcher.mock.calls[0];
		expect(url).toBe('https://graphql-listen.datocms.com');
		expect(init?.headers).toStrictEqual({
			Accept: 'application/json',
			'X-Site-Id': '12345'
		});
	});

	it('with a token and a project ID: sends the two headers', async () => {
		const { fetcher } = subscribe({ token: 'XXX', projectId: '12345' });

		await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));

		expect(fetcher.mock.calls[0][1]?.headers).toStrictEqual({
			Accept: 'application/json',
			Authorization: 'Bearer XXX',
			'X-Site-Id': '12345'
		});
	});

	it('with no token, project ID or channel creation URL: emits an error and sends no request', async () => {
		// The types refuse these options.
		const { fetcher, store } = subscribe({} as unknown as TokenOptions);

		await vi.waitFor(() => expect(get(store).error?.code).toBe('SUBSCRIPTION_NOT_STARTED'));

		expect(get(store).status).toBe('closed');
		expect(fetcher).not.toHaveBeenCalled();
	});

	it('when the route refuses the first request: emits the closed status and one error', async () => {
		const onError = vi.fn();
		const { fetcher, store } = subscribe(
			{ channelCreationUrl },
			{ onError },
			() => new Response(null, { status: 401 })
		);
		const states = recordStates(store);

		await vi.waitFor(() => expect(get(store).status).toBe('closed'));

		expect(get(store)).toStrictEqual({
			status: 'closed',
			data: null,
			error: {
				code: 'SUBSCRIPTION_NOT_STARTED',
				message: expect.stringContaining('401'),
				fatal: true,
				response: expect.objectContaining({ status: 401 })
			}
		});
		expect(states.filter(({ error }) => error)).toHaveLength(1);
		expect(onError).toHaveBeenCalledTimes(1);
		expect(fetcher).toHaveBeenCalledTimes(1);
		expect(MockEventSource.instances).toHaveLength(0);
	});

	it('when the route refuses a reconnection: emits the closed status and an error, and keeps the data', async () => {
		const onError = vi.fn();
		const responses = [channelResponse(), new Response(null, { status: 401 })];
		const { fetcher, store } = subscribe(
			{ channelCreationUrl },
			{ onError },
			() => responses.shift() as Response
		);

		const eventSource = await nextEventSource(1);
		const data = { allBlogPosts: [{ title: 'Hello' }] };

		eventSource.emit('open');
		eventSource.emit('update', { response: { data } });
		eventSource.close();

		await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
		await vi.waitFor(() => expect(get(store).status).toBe('closed'));

		expect(get(store)).toStrictEqual({
			status: 'closed',
			data,
			error: {
				code: 'SUBSCRIPTION_STOPPED',
				message: expect.stringContaining('401'),
				fatal: true,
				response: expect.objectContaining({ status: 401 })
			}
		});
		expect(onError).toHaveBeenCalledTimes(1);
		expect(MockEventSource.instances).toHaveLength(1);
	});

	it('when the route answers 429 to the first request: emits no error and tries again', async () => {
		const onError = vi.fn();
		const responses = [new Response(null, { status: 429 }), channelResponse()];
		const { fetcher, store } = subscribe(
			{ channelCreationUrl },
			{ onError },
			() => responses.shift() as Response
		);
		const states = recordStates(store);

		const eventSource = await nextEventSource(1);
		eventSource.emit('open');

		expect(fetcher).toHaveBeenCalledTimes(2);
		expect(get(store).status).toBe('connected');
		expect(states.filter(({ error }) => error)).toHaveLength(0);
		expect(onError).toHaveBeenCalledTimes(1);
	});

	it('when the first response has no channel URL: emits the closed status and an error', async () => {
		const { fetcher, store } = subscribe(
			{ channelCreationUrl },
			{},
			() => new Response('{}', { headers: { 'Content-Type': 'application/json' } })
		);

		await vi.waitFor(() => expect(get(store).error?.code).toBe('SUBSCRIPTION_NOT_STARTED'));

		expect(get(store).status).toBe('closed');
		expect(fetcher).toHaveBeenCalledTimes(1);
		expect(MockEventSource.instances).toHaveLength(0);
	});

	it.each([429, 500])(
		'when a reconnection gets the status %i: emits no error and tries again',
		async (status) => {
			const onError = vi.fn();
			const responses = [channelResponse(), new Response(null, { status }), channelResponse()];
			const { fetcher, store } = subscribe(
				{ channelCreationUrl },
				{ onError },
				() => responses.shift() as Response
			);
			const states = recordStates(store);

			const firstEventSource = await nextEventSource(1);
			firstEventSource.emit('open');
			firstEventSource.close();

			const secondEventSource = await nextEventSource(2);
			secondEventSource.emit('open');

			expect(fetcher).toHaveBeenCalledTimes(3);
			expect(get(store).status).toBe('connected');
			expect(states.filter(({ error }) => error)).toHaveLength(0);
			expect(onError).toHaveBeenCalledTimes(1);
		}
	);

	it('when the component unmounts before the channel opens: closes the channel and emits no state', async () => {
		const { store, unmount } = subscribe({ channelCreationUrl });
		const eventSource = await nextEventSource(1);

		unmount();
		const states = recordStates(store);

		eventSource.emit('open');
		eventSource.emit('update', { response: { data: { allBlogPosts: [] } } });

		await vi.waitFor(() => expect(eventSource.close).toHaveBeenCalledTimes(1));
		expect(states).toHaveLength(1);
	});

	it('when the component unmounts before the route refuses the request: emits no state', async () => {
		let respond: (response: Response) => void = () => {};
		const onError = vi.fn();
		const { fetcher, store, unmount } = subscribe(
			{ channelCreationUrl },
			{ onError },
			() =>
				new Promise<Response>((resolve) => {
					respond = resolve;
				})
		);

		await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));

		unmount();
		const states = recordStates(store);

		respond(new Response(null, { status: 401 }));

		await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
		await nextTask();
		expect(states).toHaveLength(1);
	});

	it('when the component unmounts after a reconnection: closes the open channel', async () => {
		const { store, unmount } = subscribe({ channelCreationUrl });

		const firstEventSource = await nextEventSource(1);
		firstEventSource.emit('open');
		firstEventSource.close();

		const secondEventSource = await nextEventSource(2);
		secondEventSource.emit('open');
		await nextTask();

		unmount();

		expect(secondEventSource.close).toHaveBeenCalledTimes(1);
		expect(get(store).status).toBe('closed');
	});

	it('with `enabled: false`: sends no request', async () => {
		const { fetcher, store } = subscribe({ channelCreationUrl }, { enabled: false });

		await nextTask();

		expect(fetcher).not.toHaveBeenCalled();
		expect(get(store).status).toBe('closed');
	});
});

// `svelte-check` checks these values: a line below `@ts-expect-error` must
// have a type error.
describe('the types of the options', () => {
	const maybeToken = undefined as string | undefined;

	it('require a token, a project ID or a channel creation URL', () => {
		const accepted: QuerySubscriptionOptions<unknown, unknown>[] = [
			{ query, token: 'XXX' },
			{ query, token: 'XXX', baseUrl },
			{ query, token: 'XXX', includeDrafts: true },
			{ query, channelCreationUrl },
			{ query, projectId: '12345' },
			{ query, projectId: '12345', includeDrafts: false },
			{ query, projectId: '12345', token: maybeToken },
			{ query, projectId: '12345', token: 'XXX', includeDrafts: true, contentLink: 'v1' },
			{ enabled: false },
			{ enabled: false, query }
		];

		const refused: QuerySubscriptionOptions<unknown, unknown>[] = [
			// @ts-expect-error no token, project ID or channel creation URL
			{ query },
			// @ts-expect-error the token is possibly undefined
			{ query, token: maybeToken },
			// @ts-expect-error a base URL needs a token or a project ID
			{ query, baseUrl },
			// @ts-expect-error a token and a channel creation URL exclude each other
			{ query, token: 'XXX', channelCreationUrl },
			// @ts-expect-error the route sets the options of the request
			{ query, channelCreationUrl, includeDrafts: true },
			// @ts-expect-error the route selects the project
			{ query, channelCreationUrl, projectId: '12345' },
			// @ts-expect-error draft records need a token
			{ query, projectId: '12345', includeDrafts: true },
			// @ts-expect-error Content Link needs a token
			{ query, projectId: '12345', contentLink: 'v1' }
		];

		expect(accepted).toHaveLength(10);
		expect(refused).toHaveLength(8);
	});
});
