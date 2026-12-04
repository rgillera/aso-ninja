// Shared by the Developer Contacts page and /admin/contacts/export?batch=N.
export const CONTACT_EXPORT_BATCH_SIZE = 5000;

export type ContactExportBatch = { batch: number; row_count: number; exported_at: string };
