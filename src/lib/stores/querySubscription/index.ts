import {
	RequestRefusedError,
	subscribeToQuery,
	type ChannelErrorData,
	type ConnectionStatus,
	type DistributiveOmit,
	type Options,
	type UnsubscribeFn
} from 'datocms-listen';
import { onMount } from 'svelte';
import { writable } from 'svelte/store';

export type SubscribeToQueryOptions<QueryResult, QueryVariables> = DistributiveOmit<
	Options<QueryResult, QueryVariables>,
	'onStatusChange' | 'onUpdate' | 'onChannelError'
>;

export type EnabledQuerySubscriptionOptions<QueryResult, QueryVariables> = {
	/** Whether the subscription has to be performed or not */
	enabled?: true;
	/** The initial data to use while the initial request is being performed */
	initialData?: QueryResult;
} & SubscribeToQueryOptions<QueryResult, QueryVariables>;

export type DisabledQuerySubscriptionOptions<QueryResult, QueryVariables> = {
	/** Whether the subscription has to be performed or not */
	enabled: false;
	/** The initial data to use while the initial request is being performed */
	initialData?: QueryResult;
} & Partial<SubscribeToQueryOptions<QueryResult, QueryVariables>>;

export type QuerySubscriptionOptions<QueryResult, QueryVariables> =
	| EnabledQuerySubscriptionOptions<QueryResult, QueryVariables>
	| DisabledQuerySubscriptionOptions<QueryResult, QueryVariables>;

export type Subscription<QueryResult> = {
	error: ChannelErrorData | null;
	data: QueryResult | null;
	status: ConnectionStatus | null;
};

/**
 * Makes the error that the store emits when the subscription does not start or
 * stops, for example when the server refuses a request with a 3xx or 4xx status.
 */
function subscriptionError(
	code: 'SUBSCRIPTION_NOT_STARTED' | 'SUBSCRIPTION_STOPPED',
	error: unknown
): ChannelErrorData {
	return {
		code,
		message: error instanceof Error ? error.message : String(error),
		fatal: true,
		...(error && typeof error === 'object' && 'response' in error
			? { response: error.response }
			: {})
	};
}

export function querySubscription<QueryResult = unknown, QueryVariables = unknown>(
	options: QuerySubscriptionOptions<QueryResult, QueryVariables>
) {
	const { enabled, initialData, ...other } = options;
	const subscribeToQueryOptions = other as EnabledQuerySubscriptionOptions<
		QueryResult,
		QueryVariables
	>;

	const { subscribe, update } = writable<Subscription<QueryResult>>({
		error: null,
		data: initialData || null,
		status: enabled === false ? 'closed' : 'connecting'
	});

	onMount(() => {
		if (enabled === false) {
			update((old) => ({ ...old, status: 'closed' }));
			return;
		}

		let unsubscribe: UnsubscribeFn | null = null;
		let mounted = true;
		let connected = false;

		// The subscription can continue for some time after the component unmounts.
		// It does not change the state then.
		const updateWhileMounted = (changes: Partial<Subscription<QueryResult>>) => {
			if (mounted) {
				update((old) => ({ ...old, ...changes }));
			}
		};

		async function subscribe() {
			try {
				unsubscribe = await subscribeToQuery<QueryResult, QueryVariables>({
					...subscribeToQueryOptions,
					onStatusChange: (status) => {
						if (status === 'connected') {
							connected = true;
						}

						updateWhileMounted({ status });
					},
					onUpdate: (updateData) => {
						updateWhileMounted({ error: null, data: updateData.response.data });
					},
					onChannelError: (errorData) => {
						updateWhileMounted({ error: errorData, data: null });
					},
					onError: (event) => {
						// Before the first connection, `subscribeToQuery` rejects with this
						// error, and the `catch` block below reports it. After other errors,
						// `subscribeToQuery` tries again.
						if (connected && event.data instanceof RequestRefusedError) {
							updateWhileMounted({
								error: subscriptionError('SUBSCRIPTION_STOPPED', event.data)
							});
						}

						subscribeToQueryOptions.onError?.(event);
					}
				});

				// The component can unmount before the channel opens.
				if (!mounted) {
					unsubscribe();
				}
			} catch (e) {
				// The subscription did not start.
				updateWhileMounted({
					error: subscriptionError('SUBSCRIPTION_NOT_STARTED', e),
					status: 'closed'
				});
			}
		}

		subscribe();

		return () => {
			if (unsubscribe) {
				unsubscribe();
			}

			mounted = false;
		};
	});

	return { subscribe };
}
