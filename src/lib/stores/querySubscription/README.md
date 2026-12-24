# Live real-time updates

`querySubscription` returns a Svelte store that you can use to implement client-side updates of the page as soon as the content changes. It uses DatoCMS's [Real-time Updates API](https://www.datocms.com/docs/real-time-updates-api/api-reference) to receive the updated query results in real-time, and is able to reconnect in case of network failures.

Live updates are great both to get instant previews of your content while editing it inside DatoCMS, or to offer real-time updates of content to your visitors (ie. news site).

## Table of Contents

<!-- START doctoc generated TOC please keep comment here to allow auto update -->
<!-- DON'T EDIT THIS SECTION, INSTEAD RE-RUN doctoc TO UPDATE -->

- [Reference](#reference)
- [Keep the API token on your server](#keep-the-api-token-on-your-server)
- [Reading a public project without a token](#reading-a-public-project-without-a-token)
- [Initialization options](#initialization-options)
- [Disabling the subscription](#disabling-the-subscription)
- [Connection status](#connection-status)
- [Error object](#error-object)
- [Example](#example)

<!-- END doctoc generated TOC please keep comment here to allow auto update -->

## Reference

Import `querySubscription` from `@datocms/svelte` and use it inside your components like this:

```js
import { querySubscription } from '@datocms/svelte';

const subscription = querySubscription(options: Options);
```

## Keep the API token on your server

Real-time updates use one route of your website, for your visitors and for editors in Draft Mode. The route has the API token and asks DatoCMS for a channel. The browser receives only the URL of the channel.

Add [`datocms-listen`](https://github.com/datocms/datocms-listen#keep-the-api-token-on-your-server) to your project:

```
npm install --save datocms-listen
```

Then add the route. For example, in SvelteKit:

```ts
// src/routes/api/realtime-subscriptions/+server.ts
import { env } from '$env/dynamic/private';
import { isDraftModeEnabled } from '$lib/draftMode.server';
import { json } from '@sveltejs/kit';
import { createChannel, RequestRefusedError, TooManyRequestsError } from 'datocms-listen';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async (event) => {
  const body = await event.request.json().catch(() => null);

  if (typeof body?.query !== 'string') {
    return new Response('Invalid request body', { status: 400 });
  }

  try {
    const { url } = await createChannel(body.query, {
      variables: body.variables,
      token: env.PRIVATE_DATOCMS_READONLY_API_TOKEN!,
      // A helper of your website: it checks the signed Draft Mode cookie of the
      // request. Use the same helper as your pages.
      includeDrafts: isDraftModeEnabled(event)
    });

    return json({ url });
  } catch (error) {
    if (error instanceof RequestRefusedError || error instanceof TooManyRequestsError) {
      // The browser tries again after a 429, and stops after another 4xx status
      const retryAfter = error.response.headers.get('Retry-After');

      return new Response(null, {
        status: error.response.status,
        headers: retryAfter ? { 'Retry-After': retryAfter } : {}
      });
    }

    throw error;
  }
};
```

In your component, set `channelCreationUrl` to this route:

```js
const subscription = querySubscription({
  query: `
    query AppQuery($first: IntType) {
      allBlogPosts(first: $first) {
        slug
        title
      }
    }`,
  variables: { first: 10 },
  channelCreationUrl: '/api/realtime-subscriptions'
});
```

Some points to know about the route:

- **The route sets the options.** The browser sends only the query and its variables. Give `createChannel()` the same options that your pages use, such as `environment`, `excludeInvalid` and `contentLink`. Make the same access checks too, such as a login: without them, the route gives the content to everyone.
- **Make a new channel for each request.** The browser must open the URL within 15 seconds, and it calls the route again each time it reconnects. Do not cache the response.
- **Use the same origin as your pages.** The browser then sends the Draft Mode cookie to the route. On another origin, the CORS policy of the route must allow the `Content-Type` header and expose the `Retry-After` header.

An app with no server cannot keep a token secret: it uses the `token` option in place of `channelCreationUrl`, and everyone who opens the app can read the token.

## Reading a public project without a token

A public project lets anyone read its published content. Give the ID of the project in `projectId`, in place of `channelCreationUrl` or `token`:

```js
const subscription = querySubscription({
  query: `
    query AppQuery {
      allBlogPosts(first: 10) {
        title
      }
    }`,
  projectId: '12345'
});
```

The subscription receives only the published version of the records: `includeDrafts` and `contentLink` need a token. To send drafts to editors, use [the route of your server](#keep-the-api-token-on-your-server).

## Initialization options

| prop               | type                                                                                       | required           | description                                                                                      | default                              |
| ------------------ | ------------------------------------------------------------------------------------------ | ------------------ | ------------------------------------------------------------------------------------------------ | ------------------------------------ |
| enabled            | boolean                                                                                    | :x:                | Whether the subscription has to be performed or not (see [Disabling the subscription](#disabling-the-subscription)) | true                                 |
| query              | string \| [`TypedDocumentNode`](https://github.com/dotansimha/graphql-typed-document-node) | :white_check_mark: | The GraphQL query to subscribe                                                                   |                                      |
| channelCreationUrl | string                                                                                     | unless `token` or `projectId` is set | The URL of [the route of your server](#keep-the-api-token-on-your-server) that creates the channel |                                      |
| token              | string                                                                                     | unless `channelCreationUrl` or `projectId` is set | DatoCMS API token to use, in place of `channelCreationUrl`: only for an app with no server |                                      |
| projectId          | string                                                                                     | unless `channelCreationUrl` or `token` is set | ID of [a public project](#reading-a-public-project-without-a-token), to read it with no token |                                      |
| variables          | Object                                                                                     | :x:                | GraphQL variables for the query                                                                  |                                      |
| includeDrafts      | boolean                                                                                    | :x:                | If true, draft records will be returned                                                          |                                      |
| excludeInvalid     | boolean                                                                                    | :x:                | If true, invalid records will be filtered out                                                    |                                      |
| environment        | string                                                                                     | :x:                | The name of the DatoCMS environment where to perform the query (defaults to primary environment) |                                      |
| contentLink        | `'v1'`                                                                                     | :x:                | If set, embed metadata that enable [Content Link](https://www.datocms.com/docs/content-delivery-api/api-endpoints#content-link) |                                      |
| baseEditingUrl     | string                                                                                     | :x:                | The base URL of the DatoCMS project                                                              |                                      |
| returnCacheTags    | boolean                                                                                    | :x:                | If true, receive the Cache Tags associated with the query                                        |                                      |
| initialData        | Object                                                                                     | :x:                | The initial data to use on the first render                                                      |                                      |
| reconnectionPeriod | number                                                                                     | :x:                | In case of network errors, the period (in ms) to wait to reconnect                               | 1000                                 |
| fetcher            | a [fetch-like function](https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API)        | :x:                | The fetch function to use to perform the registration query                                      | window.fetch                         |
| eventSourceClass   | an [EventSource-like](https://developer.mozilla.org/en-US/docs/Web/API/EventSource) class  | :x:                | The EventSource class to use to open up the SSE connection                                       | window.EventSource                   |
| baseUrl            | string                                                                                     | :x:                | The base URL to use to perform the query                                                         | `https://graphql-listen.datocms.com` |

## Disabling the subscription

Real-time updates are usually only wanted in a specific context — say, when Draft Mode is active — while regular visitors should just get the content that was fetched on the server. Instead of conditionally calling the store (which you cannot do: `querySubscription` calls `onMount`, so it must be invoked unconditionally during component initialization), pass `enabled: false`:

```js
const subscription = querySubscription({
  enabled: false,
  initialData: data.page // returned by your `load` function
});
```

When `enabled` is `false`:

- no connection is ever opened;
- the store emits `initialData` as its `data`, and `closed` as its `status`;
- every other option becomes optional. TypeScript enforces this: `QuerySubscriptionOptions` is a union of `EnabledQuerySubscriptionOptions` (where `query` is required, together with a `channelCreationUrl`, a `token` or a `projectId`) and `DisabledQuerySubscriptionOptions` (where they are not), so a disabled subscription type-checks with `initialData` alone.

This is what lets a single component render both the static and the live version of a page, toggling one boolean.

## Connection status

The `status` property represents the state of the server-sent events connection. It can be one of the following:

- `connecting`: the subscription channel is trying to connect
- `connected`: the channel is open, we're receiving live updates
- `closed`: the channel is not open. Either it has been permanently closed due to a fatal error (ie. an invalid query), or the server refused a request (see [Error object](#error-object)), or the store waits to try again, or the subscription was never started because `enabled` is `false`

## Error object

| prop     | type   | description                                             |
| -------- | ------ | ------------------------------------------------------- |
| code     | string | The code of the error (ie. `INVALID_QUERY`)             |
| message  | string | An human friendly message explaining the error          |
| response | Object | The raw response returned by the endpoint, if available |

The store stops when the server refuses a request, with a 3xx status, or a 4xx status other than 429. The `status` is then `closed`, and the `code` of the error is:

- `SUBSCRIPTION_NOT_STARTED`, if no channel opened before. The store also stops with this code if the response has no channel URL;
- `SUBSCRIPTION_STOPPED`, if the request is a reconnection. `data` keeps the last content received.

After a 429 or 5xx status, or a network error, the store tries again.

A token that is not valid does not refuse the request: the channel opens, then sends an error with the code `INVALID_QUERY`.

## Example

```svelte
<script>
  import { querySubscription } from '@datocms/svelte';

  const subscription = querySubscription({
    enabled: true,
    query: `
      query AppQuery($first: IntType) {
        allBlogPosts(first: $first) {
          slug
          title
        }
      }`,
    variables: { first: 10 },
    channelCreationUrl: '/api/realtime-subscriptions',
  });

  $: ({ data, error, status } = $subscription);

  const statusMessage = {
    connecting: 'Connecting to DatoCMS...',
    connected: 'Connected to DatoCMS, receiving live updates!',
    closed: 'Connection closed',
  };
</script>

<p>Connection status: {statusMessage[status]}</p>

{#if error}
  <h1>Error: {error.code}</h1>
  <p>{error.message}</p>
  {#if error.response}
    <pre>{JSON.stringify(error.response, null, 2)}</pre>
  {/if}
{/if}

{#if data}
  <ul>
    {#each data.allBlogPosts as blogPost (blogPost.slug)}
      <li>{blogPost.title}</li>
    {/each}
  </ul>
{/if}
```

For a complete, production-style setup, see the [DatoCMS SvelteKit Starter Kit](https://github.com/datocms/sveltekit-starter-kit), which wires `querySubscription` into a draft-mode / [Visual Editing](https://www.datocms.com/docs/visual-editing) flow:

- **[`src/lib/datocms/queries.ts`](https://github.com/datocms/sveltekit-starter-kit/blob/main/src/lib/datocms/queries.ts)** — the `generateRealtimeSubscription()` helper returns the `QuerySubscriptionOptions` object this store consumes: it fetches `initialData` with `executeQuery`, and only sets `enabled: true` when Draft Mode is active.
- **[`src/routes/page/[slug]/+page.server.ts`](https://github.com/datocms/sveltekit-starter-kit/blob/main/src/routes/page/%5Bslug%5D/+page.server.ts)** — the `load` function composes the typed GraphQL query and returns `generateRealtimeSubscription(event, query, { slug })` as `data.subscription`.
- **[`src/routes/page/[slug]/+page.svelte`](https://github.com/datocms/sveltekit-starter-kit/blob/main/src/routes/page/%5Bslug%5D/+page.svelte)** — the component calls `querySubscription(data.subscription)` and renders from `$subscription.data` (the site-wide [`+layout.svelte`](https://github.com/datocms/sveltekit-starter-kit/blob/main/src/routes/+layout.svelte) uses the same pattern).
