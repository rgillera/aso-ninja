// Shared by the Developer Contacts page and /admin/contacts/export?segment=S&batch=N.

// "all": every app with an email. "small": apps with SMALL_APP_MAX_INSTALLS or
// fewer, leaving out developers who also have a 1M+ app.
export type ContactExportSegment = "all" | "small";
export const SMALL_APP_MAX_INSTALLS = 999_999;

export type ContactExportBatch = { segment: ContactExportSegment; batch: number; row_count: number; exported_at: string };

// Every batch is 10k rows, except batch 1 of "all", which stays at 5k because
// it was already exported at that size: its batch 2 = rows 5,001-15,000,
// batch 3 = 15,001-25,000, ...
export const CONTACT_EXPORT_BATCH_SIZE = 10000;
const FIRST_BATCH_SIZE: Record<ContactExportSegment, number> = { all: 5000, small: CONTACT_EXPORT_BATCH_SIZE };

// 0-based offset and size of batch N (1-based).
export function contactExportBatchRange(segment: ContactExportSegment, batch: number): { start: number; size: number } {
  const first = FIRST_BATCH_SIZE[segment];
  if (batch === 1) return { start: 0, size: first };
  return { start: first + (batch - 2) * CONTACT_EXPORT_BATCH_SIZE, size: CONTACT_EXPORT_BATCH_SIZE };
}

export function contactExportBatchCount(segment: ContactExportSegment, total: number): number {
  if (total <= 0) return 0;
  const first = FIRST_BATCH_SIZE[segment];
  if (total <= first) return 1;
  return 1 + Math.ceil((total - first) / CONTACT_EXPORT_BATCH_SIZE);
}
