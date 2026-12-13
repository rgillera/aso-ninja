// Shared by the Developer Contacts page and /admin/contacts/export?batch=N.
// Batch 1 is the first 5k rows (already exported at that size); every batch
// after it is 10k: batch 2 = rows 5,001-15,000, batch 3 = 15,001-25,000, ...
export const CONTACT_EXPORT_FIRST_BATCH_SIZE = 5000;
export const CONTACT_EXPORT_BATCH_SIZE = 10000;

// 0-based offset and size of batch N (1-based).
export function contactExportBatchRange(batch: number): { start: number; size: number } {
  if (batch === 1) return { start: 0, size: CONTACT_EXPORT_FIRST_BATCH_SIZE };
  return {
    start: CONTACT_EXPORT_FIRST_BATCH_SIZE + (batch - 2) * CONTACT_EXPORT_BATCH_SIZE,
    size: CONTACT_EXPORT_BATCH_SIZE,
  };
}

export function contactExportBatchCount(total: number): number {
  if (total <= 0) return 0;
  if (total <= CONTACT_EXPORT_FIRST_BATCH_SIZE) return 1;
  return 1 + Math.ceil((total - CONTACT_EXPORT_FIRST_BATCH_SIZE) / CONTACT_EXPORT_BATCH_SIZE);
}

// "all": every app with an email. "small": apps with SMALL_APP_MAX_INSTALLS or
// fewer, leaving out developers who also have a 1M+ app.
export type ContactExportSegment = "all" | "small";
export const SMALL_APP_MAX_INSTALLS = 999_999;

export type ContactExportBatch = { segment: ContactExportSegment; batch: number; row_count: number; exported_at: string };
