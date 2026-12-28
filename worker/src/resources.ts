export const IMAGE_ROUTE = '/api/images/';
export const MAX_ID_LENGTH = 200;

interface ImageRow {
  id: string;
  alt_text: string;
  sort_order: number;
  width: number | null;
  height: number | null;
  content_type: string;
}

// uploaded_by is left out: in Stage 2 it is an admin's email address.
export interface ListingImage {
  id: string;
  url: string;
  altText: string;
  sortOrder: number;
  width: number | null;
  height: number | null;
  contentType: string;
}

export function imageUrl(imageId: string): string {
  return IMAGE_ROUTE + encodeURIComponent(imageId);
}

function listingImage(row: ImageRow): ListingImage {
  return {
    id: row.id,
    url: imageUrl(row.id),
    altText: row.alt_text,
    sortOrder: row.sort_order,
    width: row.width,
    height: row.height,
    contentType: row.content_type,
  };
}

function imagesStatement(db: D1Database, resourceId: string): D1PreparedStatement {
  return db
    .prepare(
      `SELECT id, alt_text, sort_order, width, height, content_type FROM resource_images
      WHERE resource_id = ? ORDER BY sort_order, created_at, id`,
    )
    .bind(resourceId);
}

// One round trip for the resource and its images. Returns null for an unknown id.
async function resourceAndImages(
  db: D1Database,
  id: string,
  resourceColumn: 'record_json' | '1',
): Promise<{ record: string; images: ListingImage[] } | null> {
  const [resource, images] = await db.batch<Record<string, unknown>>([
    // A rejected listing has no page on the site, so it isn't served here either.
    db.prepare(`SELECT ${resourceColumn} AS record FROM resources WHERE id = ? AND curation_status IS NOT 'rejected'`).bind(id),
    imagesStatement(db, id),
  ]);
  const row = resource.results[0];
  if (!row) return null;
  return { record: String(row.record), images: (images.results as unknown as ImageRow[]).map(listingImage) };
}

// The record is copied from record_json as text, so it is exactly the catalog's object.
export async function resourceBody(db: D1Database, id: string): Promise<string | null> {
  const found = await resourceAndImages(db, id, 'record_json');
  return found && `{"resource":${found.record},"images":${JSON.stringify(found.images)}}`;
}

export async function resourceImagesBody(db: D1Database, id: string): Promise<string | null> {
  const found = await resourceAndImages(db, id, '1');
  return found && JSON.stringify({ images: found.images });
}

export async function imageFile(db: D1Database, bucket: R2Bucket, imageId: string): Promise<Response | null> {
  const row = await db
    .prepare(
      `SELECT i.r2_key, i.content_type FROM resource_images i JOIN resources r ON r.id = i.resource_id
      WHERE i.id = ? AND r.curation_status IS NOT 'rejected'`,
    )
    .bind(imageId)
    .first<{ r2_key: string; content_type: string }>();
  if (!row) return null;
  const object = await bucket.get(row.r2_key);
  if (!object) return null;
  return new Response(object.body, {
    headers: {
      'content-type': row.content_type,
      // An image id never changes its content: a replaced image gets a new id.
      'cache-control': 'public, max-age=31536000, immutable',
      etag: object.httpEtag,
    },
  });
}
