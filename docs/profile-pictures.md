# Profile pictures and patient contact details

For the gated Cognito profile rollout and post-cutover object inventory rules, see the [Cognito profile cutover](cognito-profile-cutover.md).

Apply [migration 0007](../drizzle/0007_profile_details.sql) before deploying the app revision. It adds nullable `users.photo_object_key` and `patient_profiles.contact_number` columns and a contact format constraint. Existing accounts need no backfill. Cognito continues to supply the initial application display name and can suggest a date of birth during onboarding. PostgreSQL keeps the edited name and the confirmed birth date. The care contact number stays in the patient’s own health profile.

## Private storage

- Set `AWS_STORAGE_BUCKET` to the name of an existing private bucket in the same Learner Lab region as `AWS_REGION`. Use a bucket name without dots, such as `dms-profile-photos-example`. The app uses the regional S3 endpoint.
- Keep S3 Block Public Access enabled and use the bucket’s default server-side encryption. The existing approved instance or lab role needs `s3:PutObject` and `s3:GetObject` on `arn:aws:s3:::<bucket>/profile-photos/*`. Use the AWS credential provider chain with the permitted temporary credentials or instance role.
- Account and the signed-in header issue a 60-second read URL after verifying the session and resolving the user’s saved reference. Treat that URL as temporary bearer access and keep it out of logs. A null reference uses the bundled image without making an S3 request. Other users’ care cards show the bundled avatar. [Amazon S3 presigned URLs](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html)
- Upload accepts JPEG, PNG, and WebP images up to 768 KiB. The server uses the first frame of animated images, resizes the picture to at most 512 pixels per side, strips metadata, and saves a WebP avatar. Sharp's built-in decoder safeguards still apply.

If an upload fails, look for the `Profile picture update failed` application log and its stage and code. For `s3-upload` with `AccessDenied`, check the running app role's `s3:PutObject` access to the private profile prefix. For `ExpiredToken`, renew the Learner Lab credentials used by the app. For `cognito-write`, check the configured app client's write access to `picture`. The diagnostic omits keys, URLs, credentials, and provider response bodies.

## Owner cleanup

Use the PostgreSQL-only inventory below for legacy mode. Once Cognito profiles are enabled, use the cutover inventory procedure and protect both sources during the rollback window.

- Each upload uses a new write-once key. The database update checks the previously displayed reference, so a stale request cannot overwrite or clear a newer one.
- Removed and superseded photos, and uploads whose database update failed, can remain as private unreferenced objects. To clean them up, pause and drain profile photo writes, then compare the S3 inventory under `profile-photos/` with all current non-null `users.photo_object_key` values. Recheck the active references immediately before deleting the confirmed unreferenced objects. The application role needs no delete permission.

## Owner acceptance

Use synthetic accounts in Learner Lab. Check the bundled picture in Account and the desktop and mobile header for a new account and an existing account with a null photo. Upload a picture, replace it, simulate an upload failure, and remove the picture. Check the old picture after the simulated failure, then the default after removal. Force a custom image request to fail and confirm the default appears while a reload can still retrieve the saved photo. Verify the bucket rejects unsigned reads and expired read URLs. Try submitting an old Account form after changing to a second synthetic account and confirm neither account's picture changes.

For patients, sign in with a verified account that supplies a birthdate and a second account that omits it. Check that onboarding suggests a valid birthdate only when the PostgreSQL date is empty. Save the form, edit the app name, and sign in again to confirm both values persist. Set and clear a synthetic international contact number and confirm a second patient cannot modify it.
