// Private S3 storage for Field app photos. On Elastic Beanstalk, the AWS SDK
// uses the instance profile; local development can use the normal AWS profile.
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectsCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

// Bucket details come from deployment configuration; an empty bucket disables uploads.
const bucket = process.env.FIELD_PHOTOS_BUCKET || '';
const region = process.env.FIELD_PHOTOS_REGION || process.env.AWS_REGION || process.env.SES_REGION || 'ap-southeast-2';
const prefix = (process.env.FIELD_PHOTOS_PREFIX || 'field-entries').replace(/^\/+|\/+$/g, '');
const client = new S3Client({ region });
const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']);
// Map accepted image MIME types to safe file extensions; uploaded names are not trusted for S3 object keys.
const extensions = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
  'image/heic': 'heic', 'image/heif': 'heif'
};

// Keep upload validation and S3 key construction in one module for both new and retried entries.
// Let the API report clearly when deployment has no photo bucket configured.
function isConfigured() { return Boolean(bucket); }
// Reject the entire photo set if any file is not one of the allowed image formats.
function validatePhotoFiles(files = []) {
  return files.every(file => allowedTypes.has(String(file.mimetype || '').toLowerCase()));
}
// Derive a deterministic object key from the entry ID, offline client ID, and photo slot for safe retries.
function makeKey(entryId, clientEntryId, index, mimeType) {
  return `${prefix}/${entryId}/${clientEntryId}/${index + 1}.${extensions[mimeType]}`;
}

// Store private image objects and their database references. Stable keys make a retry
// overwrite the same image slot instead of creating duplicate objects.
async function storeEntryPhotos(entryId, clientEntryId, files, db) {
  // Read existing links first so updates can preserve current objects and remove only stale photos later.
  const existing = await db('photo').where({ entry_id: entryId }).select('photo_id', 's3_key');
  if (files.length && !bucket) throw new Error('FIELD_PHOTOS_BUCKET is not configured.');
  if (existing.length && !bucket) throw new Error('S3 is required to update or remove saved photos.');

  const objects = files.map((file, index) => ({
    file,
    key: makeKey(entryId, clientEntryId, index, String(file.mimetype).toLowerCase())
  }));

  // Stable keys make retries idempotent: a retry overwrites its same photo slot.
  for (const object of objects) {
    await client.send(new PutObjectCommand({
      Bucket: bucket,
      Key: object.key,
      Body: object.file.buffer,
      ContentType: String(object.file.mimetype).toLowerCase(),
      CacheControl: 'private, max-age=0, no-cache'
    }));
  }

  // Persist one relational photo row for every object uploaded to S3; the stable key handles repeated syncs.
  if (objects.length) {
    await db('photo')
      .insert(objects.map(object => ({ entry_id: entryId, s3_key: object.key })))
      .onConflict('s3_key').merge({ entry_id: entryId });
  }

  // Any previous key omitted from this submission is stale; remove its S3 object and database row.
  const keep = new Set(objects.map(object => object.key));
  const stale = existing.filter(photo => !keep.has(photo.s3_key));
  if (stale.length) {
    await client.send(new DeleteObjectsCommand({
      Bucket: bucket,
      Delete: { Objects: stale.map(photo => ({ Key: photo.s3_key })), Quiet: true }
    }));
    await db('photo').whereIn('photo_id', stale.map(photo => photo.photo_id)).del();
  }
  return objects.map(object => object.key);
}

// Preview links expire quickly; this keeps the S3 bucket private while allowing the UI to display images.
async function signedReadUrl(key) {
  if (!bucket) return null;
  // Generate short-lived read access without making the underlying S3 bucket public.
  return getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 300 });
}

module.exports = { isConfigured, validatePhotoFiles, storeEntryPhotos, signedReadUrl };
