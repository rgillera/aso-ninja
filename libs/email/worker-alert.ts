// Internal alert to the super admins (SUPER_ADMIN_EMAILS) about the store
// worker droplets, sent by app/api/cron/worker-alerts. One email per cron run
// that has something new, still ongoing (every few hours) or resolved.

export type WorkerAlertItem = { key: string; detail: string; since: string };

export type WorkerAlertDigest = {
  opened: WorkerAlertItem[];
  ongoing: WorkerAlertItem[];
  resolved: WorkerAlertItem[];
  adminUrl: string;
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function utc(iso: string): string {
  return `${iso.slice(0, 16).replace("T", " ")} UTC`;
}

export function workerAlertSubject(d: WorkerAlertDigest): string {
  const open = d.opened.length + d.ongoing.length;
  if (open === 0) return "Store workers: all clear";
  const first = (d.opened[0] ?? d.ongoing[0]).detail;
  return open === 1 ? `Store workers: ${first}` : `Store workers: ${open} problems, including ${first}`;
}

function section(title: string, items: WorkerAlertItem[], showSince: boolean) {
  if (!items.length) return { html: "", text: "" };
  return {
    html: `<p><strong>${title}</strong></p><ul>${items
      .map((i) => `<li>${escapeHtml(i.detail)}${showSince ? ` <span style="color:#6b7280">(since ${utc(i.since)})</span>` : ""}</li>`)
      .join("")}</ul>`,
    text: `${title}\n${items.map((i) => `- ${i.detail}${showSince ? ` (since ${utc(i.since)})` : ""}`).join("\n")}\n`,
  };
}

export function renderWorkerAlertHtml(d: WorkerAlertDigest): string {
  const parts = [section("New", d.opened, false), section("Still happening", d.ongoing, true), section("Resolved", d.resolved, false)];
  return `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; font-size: 15px; line-height: 1.6; color: #111827;">
  ${parts.map((p) => p.html).join("\n  ")}
  <p><a href="${d.adminUrl}">Open the Workers page</a></p>
  <p style="color:#6b7280; font-size: 13px;">Sent by the worker-alerts cron. Ongoing problems repeat every 6 hours until resolved.</p>
</div>`;
}

export function renderWorkerAlertText(d: WorkerAlertDigest): string {
  const parts = [section("New", d.opened, false), section("Still happening", d.ongoing, true), section("Resolved", d.resolved, false)];
  return `${parts.map((p) => p.text).filter(Boolean).join("\n")}\nWorkers page: ${d.adminUrl}\n`;
}
