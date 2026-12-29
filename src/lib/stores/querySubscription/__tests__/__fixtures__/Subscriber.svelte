<script lang="ts">
	import { querySubscription, type QuerySubscriptionOptions } from '../../../..';

	export let options: QuerySubscriptionOptions<unknown, unknown>;
	export let onStore: (store: ReturnType<typeof querySubscription>) => void = () => {};

	onStore(querySubscription(options));
</script>
