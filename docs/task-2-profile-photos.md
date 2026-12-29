# Profile photo uploads and completion

## Application behavior

Account accepts JPEG, PNG and WebP originals up to exactly 5,242,880 bytes when the existing asynchronous write flag is enabled. The browser hashes the selected file and sends its SHA-256, size and MIME type to an authenticated Account action. The action registers the latest upload UUID in the existing RDS tables and calls the existing `POST /photo-uploads/stage` route. The route still uses AWS_IAM and the owner-bound Ed25519 application assertion.

Photo Operations returns a two-minute presigned S3 PUT for the exact UUID-scoped original. The signature covers the object path, Content-Length, Content-Type, SHA-256 checksum, matching metadata, Cache-Control and `If-None-Match: *`. A raw File body gives Fetch the length to send in Content-Length. S3 validates the checksum against the received bytes and rejects uploads to an existing object. The old Base64 branch retains its 768 KiB limit for older application versions. [Fetch HTTP-network-or-cache algorithm](https://fetch.spec.whatwg.org/#http-network-or-cache-fetch) · [S3 PutObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutObject.html)

Photo Operations checks the exact original's length, MIME type, ETag, optional version and S3-reported checksum before recording source metadata. The worker checks the content and SHA-256, applies EXIF orientation, and fits the first image inside 512 × 512 WebP without enlarging it. The profile worker permits 20 million decoded pixels and at most 8,192 pixels per side. At 40 million pixels, a single RGBA buffer can use about 153 MiB at 8 bits per channel or 305 MiB at 16 bits per channel, before decoder allocations and Lambda runtime overhead. The 20-million-pixel limit stays in place pending a measured peak-memory and duration test on the deployed worker configuration.

The worker writes a private, source-bound result with a create-only PUT. A terminal invalid image produces a source-bound failure marker. Photo Operations checks the original ETag and version binding and signs private reads only for WebP results. Account promotes through the existing generation check only after Photo Operations verifies the result. The previous active photo remains visible while a replacement processes and after a failed attempt. Legacy and previously promoted photos remain readable.

Account checks automatically after upload and resumes from RDS on page refresh. Checks start after 1.5 seconds and back off to 10 seconds, up to 12 automatic attempts per polling run. Manual **Check again** remains available. The page sends only one status request at a time and the database generation prevents stale results from promoting across tabs. Closing Account pauses browser checks. Returning to Account resumes an unexpired attempt. A page reload during transfer can reconcile a PUT that reached S3. An interrupted transfer that never reached S3 requires the user to select the file again.

## Owner release checks

- Verify the existing Photo Operations role can put and head originals and head resized objects, and retains its existing limited list access. Verify that its presigned PUT is accepted from the browser network under the current bucket policy and any source-network conditions. Verify that checksum-enabled HEAD works with the existing encryption and permissions. For SSE-KMS, AWS documents additional key permissions for checksum retrieval. Use the current grants and encryption settings. [S3 HeadObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_HeadObject.html) · [S3 presigned URL restrictions](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html)
- Verify the current resize role retains original reads, version reads where applicable, and resized writes, and that the S3 event subscription uses the original prefix only. Keep object privacy, the three IAM-authorized routes, and the application signing keys as configured.
- The browser sends a cross-origin PUT. Check the existing bucket CORS rules first and preserve every current rule. If the HTTPS application origin is uncovered, append this rule. Bucket CORS configuration requires owner authorization using the existing permissions. No exposed response headers are needed. [S3 CORS configuration](https://docs.aws.amazon.com/AmazonS3/latest/userguide/ManageCorsUsing.html)

```json
{
  "AllowedOrigins": ["https://dms-app.us-east-1.elasticbeanstalk.com"],
  "AllowedMethods": ["PUT"],
  "AllowedHeaders": [
    "cache-control",
    "content-type",
    "if-none-match",
    "x-amz-checksum-sha256",
    "x-amz-meta-sha256",
    "x-amz-meta-upload-size"
  ],
  "MaxAgeSeconds": 300
}
```

If the existing policy, CORS permissions or supported browser traffic cannot satisfy the exact signed length and create-only PUT, pause rollout. The alternative for separate approval is an authenticated same-origin endpoint that enforces a streaming 5 MiB limit and uses the same exact presigned S3 PUT from the server. That keeps image bytes out of API Gateway and browser S3 CORS and preserves the existing web role's narrower scope. Confirm Beanstalk request limits and bucket access for that server path first.

## Rollout and rollback

1. Confirm the recorded rollback versions and hashes of both current Lambda packages and the deployed `dms-notifications-ui-v1` Beanstalk version. Keep migration 0010 and the existing `notifications.dismissed_at` column. There is no migration or infrastructure creation for this release.
2. On the retained Linux/amd64 runtime, load both extracted ZIPs, verify native Sharp and exercise the affected handlers. Build the updated standard Beanstalk ZIP with the retained font inputs, npm cache and RPMs. The standard artifact must retain the existing HTTPS hooks. [Offline packaging baseline](deployment/task-2-lambda-node26-packaging.md) · [Standard Beanstalk bundle](deployment/eb-standard.md)
3. With separate approval, deploy the resize worker first, then Photo Operations. Confirm the older app's upload, processing check and private read still work. Verify the exact CORS rule and the signed PUT with synthetic accounts in the supported browsers before switching application traffic. Check an exact-size upload, modified length or checksum, a replay against the same key, and rejection of a browser origin outside the rule. Redact URLs and credentials from evidence.
4. Deploy the new standard app version to the existing Beanstalk environment. Confirm refresh recovery, completion, removal and previous-photo retention using synthetic accounts. Leave report, notification and Cognito resources outside the release.
5. For rollback, stop new direct uploads by returning to `dms-notifications-ui-v1`. If upload writes must stop immediately, set `TASK2_ASYNC_PHOTOS_ENABLED=false` and keep `TASK2_PHOTO_STATE_ENABLED=true` for committed and cleared pictures. Keep both new photo Lambdas through the 15-minute pending-upload window if possible so outstanding direct uploads can be reconciled. After the window, restore previous Lambda versions if needed. Keep the private read route, objects, signer configuration and migration 0010 so previously promoted pictures remain readable. Restore the previous CORS rules only if the owner added a release-specific rule.

## Local artifacts and evidence

The local Lambda candidates reuse the retained Node.js 26 Linux/amd64 dependency and lockfile bytes. Their source files, ZIP integrity and ELF architecture were checked. The retained SDK passed an offline presigning regression with synthetic credentials. Earlier Linux runtime evidence applies to the retained dependencies. The new candidate archives still need an extracted Linux handler run. The updated standard Beanstalk ZIP is pending an available offline Linux builder. [Candidate checksums and rollback inputs](../artifacts/aws/task2-profile-photo-5mib/package-manifest.json) · [Previous Lambda verification](../artifacts/aws/task2-s3-missing-candidates/deployment-manifest.json)
