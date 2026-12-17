export function pictureReference(
  bucket: string | undefined,
  id: string,
  key: string,
) {
  if (!bucket || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) return;
  if (
    !/^profile-photos\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.webp$/.test(key) ||
    !key.startsWith(`profile-photos/${id}/`)
  )
    return;
  return `s3://${bucket}/${key}`;
}

export function pictureKey(
  bucket: string | undefined,
  id: string,
  reference: string | undefined,
) {
  const key = reference?.slice(`s3://${bucket}/`.length);
  return key && pictureReference(bucket, id, key) === reference ? key : null;
}
