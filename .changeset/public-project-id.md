---
'@datocms/svelte': minor
---

Subscribe to a public project with no API token, with the `projectId` option of `querySubscription`

Give the ID of a public project in `projectId`, and no `token`, to receive its
published content. `includeDrafts` and `contentLink` still need a `token`. See
[Reading a public project without a token](https://github.com/datocms/datocms-svelte/blob/main/src/lib/stores/querySubscription/README.md#reading-a-public-project-without-a-token).

Subscriptions that use a `channelCreationUrl` or a `token` work as before.
