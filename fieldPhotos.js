// This module is the boundary between the Field app's photo files, Amazon S3, and the relational photo table.
// The actual image bytes belong in object storage because a database row should store a compact reference rather
// than a large binary file. In production on Elastic Beanstalk, the AWS SDK can obtain temporary credentials
// from the instance profile; local development can use the developer's standard AWS credential chain.
// The bucket is private: users are shown short-lived signed links instead of permanent public object URLs.
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectsCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

// Read deployment configuration once when Node loads this module. FIELD_PHOTOS_BUCKET is intentionally empty
// by default: that makes the feature report itself as not configured rather than silently writing to a wrong
// bucket. Region and prefix are configurable so one code build can be reused across environments.
const bucket = process.env.FIELD_PHOTOS_BUCKET || '';
const region = process.env.FIELD_PHOTOS_REGION || process.env.AWS_REGION || process.env.SES_REGION || 'ap-southeast-2';
const prefix = (process.env.FIELD_PHOTOS_PREFIX || 'field-entries').replace(/^\/+|\/+$/g, '');
const client = new S3Client({ region });
const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']);
// Object keys use extensions from this fixed mapping rather than trusting file.name, which originates from the
// browser and could contain confusing path separators or misleading suffixes. The MIME type is normalized to
// lowercase before it is looked up in this map.
const extensions = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
  'image/heic': 'heic', 'image/heif': 'heif'
};

// Return a Boolean configuration result for the field-entry route. This centralizes the definition of “ready”
// so upload handlers do not each invent a separate check for the bucket setting.
function isConfigured() { return Boolean(bucket); }
// Validate every file before an entry or object is written. Array.every returns true for an empty list, which is
// useful here because an entry without photos is valid; otherwise every MIME type must be in the allowlist.
function validatePhotoFiles(files = []) {
  return files.every(file => allowedTypes.has(String(file.mimetype || '').toLowerCase()));
}
// Construct a deterministic S3 key from server entry ID, offline client UUID, and one-based photo position.
// Determinism is important for offline retries: sending the same entry and photo order again targets the same
// object name, so the upload replaces that slot instead of creating a new orphaned file on every retry.
function makeKey(entryId, clientEntryId, index, mimeType) {
  return `${prefix}/${entryId}/${clientEntryId}/${index + 1}.${extensions[mimeType]}`;
}

// Persist the current set of photos for one field entry. First read existing database links so later code can
// compare the old set to the replacement set. Then upload each new image, insert or update relational references,
// and remove old objects that are no longer present. S3 and PostgreSQL do not share a transaction, so an AWS or
// database failure can leave a partial result that operations may need to reconcile; stable keys make retries safer.
async function storeEntryPhotos(entryId, clientEntryId, files, db) {
  // Capture the old photo IDs and keys before changing anything. The keys are needed to delete stale S3 objects,
  // and the primary keys are needed to remove their corresponding rows from PostgreSQL after that deletion.
  const existing = await db('photo').where({ entry_id: entryId }).select('photo_id', 's3_key');
  if (files.length && !bucket) throw new Error('FIELD_PHOTOS_BUCKET is not configured.');
  if (existing.length && !bucket) throw new Error('S3 is required to update or remove saved photos.');

  // Pair every incoming Multer file buffer with its deterministic object key. The index reflects the order
  // submitted by the app, so a repeated upload of the same ordered photo set addresses the same object slots.
  const objects = files.map((file, index) => ({
    file,
    key: makeKey(entryId, clientEntryId, index, String(file.mimetype).toLowerCase())
  }));

  // Upload bytes to S3 one at a time. PutObjectCommand carries the bucket, private object key, in-memory bytes,
  // and content type; awaiting each send ensures a later database reference is not inserted before that object's
  // upload has succeeded. Stable keys mean that repeating this request overwrites the intended slot.
  for (const object of objects) {
    await client.send(new PutObjectCommand({
      Bucket: bucket,
      Key: object.key,
      Body: object.file.buffer,
      ContentType: String(object.file.mimetype).toLowerCase(),
      CacheControl: 'private, max-age=0, no-cache'
    }));
  }

  // Store only the S3 key and parent entry ID in the photo table; the binary bytes remain in S3. The unique-key
  // conflict rule updates the parent reference when a retry reuses a key, preventing duplicate link rows.
  if (objects.length) {
    await db('photo')
      .insert(objects.map(object => ({ entry_id: entryId, s3_key: object.key })))
      .onConflict('s3_key').merge({ entry_id: entryId });
  }

  // Compare the previous set against this request's set. A previous photo absent from the new set was removed by
  // the user or replaced, so delete its S3 object and then its database pointer. Doing the object deletion first
  // avoids leaving a database row that claims a missing file exists if the AWS request fails.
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

// Create a temporary URL for an authorized preview. The database stores only a private object key; this method
// signs a read request that expires after five minutes, letting the browser load the image without changing the
// bucket's public-access settings. Callers handle AWS errors so one inaccessible preview need not break all data.
async function signedReadUrl(key) {
  if (!bucket) return null;
  // GetObjectCommand describes the object read and getSignedUrl signs that request with SDK credentials. A short
  // expiry limits how long a copied URL works; this is link expiry, not a replacement for deciding who may ask
  // the server for a link in the first place.
  return getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 300 });
}

module.exports = { isConfigured, validatePhotoFiles, storeEntryPhotos, signedReadUrl };
