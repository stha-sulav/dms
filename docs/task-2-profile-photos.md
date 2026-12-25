# Asynchronous profile photos

The current Account workflow keeps an unconfirmed original retryable until expiry and keeps the active photo until a replacement is verified. A bounded full-key S3 list can confirm absence after a HEAD denial. [Current Task 2 integration](task-2-approved-integration.md)

## Audit and local changes

| Area | Existing behavior | Local result |
| --- | --- | --- |
| Account upload | The signed-in Account action validates origin, session ownership, content and a 768 KiB limit. Sharp normalizes the photo to WebP at up to 512 × 512. The action writes a unique legacy key and conditionally replaces the PostgreSQL or Cognito active reference. | The Account form and synchronous flow still serve Task 1. [Account action](../src/features/users/server/profile-photo-actions.ts) |
| Resize worker | The supplied S3 handler reads from `task2/originals/`, runs Sharp with a 20-megapixel limit, and writes a WebP at up to 256 × 256 under `task2/resized/`. This overlaps with the Account action's resize and encoding. The worker previously allowed overwrites of its outputs. | The handler now validates the owner's UUID path, detected image format and dimensions, and enforces a 768 KiB limit for owner-scoped uploads. It reads the event version where present and checks source ETags. The deterministic resized object is create-only and carries the source ETag and optional version. Flat demo filenames retain their output naming and prior 10 MiB limit. [Resize handler](../aws/dms-photo-resize/index.mjs) |
| Active photo and delivery | PostgreSQL has one active `photo_object_key`. The Cognito mode uses a validated private picture reference. The avatar signer checks the legacy owner prefix and issues a 60-second URL. | The existing private delivery and default avatar remain available. Account has no pending upload record or asynchronous promotion path. [Photo display](../src/features/users/server/profile-photo-display.ts) |

The worker ignores events outside `task2/originals/`, including output events. On a create-only write conflict for an owner-scoped key, it leaves the existing object in place. Each upload has a distinct output key, so out-of-order completion cannot overwrite the other upload's output. Choosing the active photo remains an application responsibility.

## IAM blocker and proposed integration

The web session denies S3 operations outside `profile-photos/*`. Direct original upload, resized-object checks and private resized-object delivery are therefore unavailable to the web tier. The session also denies API Gateway invocations outside its existing report request route. [Isolation policy](../.platform/aws-isolation/session-policy.json)

For owner approval, use a dedicated photo API with exact upload, status and private-read routes. Keep direct Task 2 S3 access outside the web tier. The photo API role needs only original writes and resized reads under their respective prefixes. The resize role needs original reads and resized writes, including original version reads if the bucket emits versions. The server derives the owner and unique upload ID from the authenticated request and sends validated original bytes. The API must reject browser-supplied owner claims and S3 keys.

To complete promotion, persist one latest pending upload per account, with its upload ID, source ETag and status. Register the selection before staging the original so a slower upload cannot replace a later one. Keep the active photo visible until the server verifies the exact resized key and its source metadata, then promote only if the pending upload ID still matches. Removal must invalidate the pending upload. A failed resize or timeout should leave the active photo available and let the patient retry. The existing schema has no pending slot. Choose and approve the durable state location before introducing a schema change or an API backing store.

## Local tests and deployment prerequisites

Run `node --test aws/photo-resize.test.mjs` for the worker with mocked S3 and synthetic images processed by Sharp. It covers key scoping, source binding, size and pixel limits, duplicate deliveries, independent out-of-order outputs, and retryable S3 failures. It does not exercise Account promotion.

The existing function entry point is `index.handler`. The supplied source imports `sharp` and `@aws-sdk/client-s3` and has no bundled dependency manifest. Before packaging, confirm the deployed Node runtime, architecture, and Linux-compatible Sharp binaries or layer. Verify the existing ObjectCreated trigger is filtered to `task2/originals/` so resized writes do not invoke it. Verify bucket privacy, the approved API boundary and its effective permissions, and exercise promotion, removal during processing and two-account isolation with fictional images only after an approved rollout.

