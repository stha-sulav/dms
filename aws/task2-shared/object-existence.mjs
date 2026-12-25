export async function hasExactObject(storage, { Bucket, Key }) {
  const {
    Contents = [],
    IsTruncated,
    KeyCount,
    CommonPrefixes = [],
    Prefix,
    MaxKeys,
    NextContinuationToken,
  } = await storage.list({ Bucket, Prefix: Key, MaxKeys: 1 });
  if (
    typeof IsTruncated !== "boolean" ||
    (Prefix !== undefined && Prefix !== Key) ||
    (MaxKeys !== undefined && MaxKeys !== 1) ||
    (!IsTruncated && NextContinuationToken !== undefined) ||
    !Array.isArray(CommonPrefixes) ||
    CommonPrefixes.length !== 0 ||
    !Array.isArray(Contents) ||
    KeyCount !== Contents.length ||
    Contents.length > 1 ||
    Contents.some(
      (object) =>
        typeof object?.Key !== "string" || !object.Key.startsWith(Key),
    )
  )
    throw new Error("Invalid object listing");

  if (Contents[0]?.Key === Key) return true;
  if (IsTruncated) throw new Error("Inconclusive object listing");
  return false;
}

export async function headObject(storage, object) {
  try {
    return await storage.head(object);
  } catch (error) {
    const status = error?.$metadata?.httpStatusCode;
    if (status === 404) return null;
    if (status === 403 && !(await hasExactObject(storage, object))) return null;
    throw error;
  }
}
