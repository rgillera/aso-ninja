// Sent to an existing AppASO user when a workspace owner adds them as a
// member (inviteMemberAction in features/workspace/actions.ts). People
// without an account get Supabase's invite email instead.

export type WorkspaceAddedEmail = {
  workspaceName: string;
  inviterName: string | null;
  url: string;
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function who(e: WorkspaceAddedEmail) {
  return e.inviterName?.trim() || "A teammate";
}

export function workspaceAddedSubject(e: WorkspaceAddedEmail): string {
  return `You've been added to ${e.workspaceName} on AppASO`;
}

export function renderWorkspaceAddedHtml(e: WorkspaceAddedEmail): string {
  return `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; font-size: 15px; line-height: 1.6; color: #111827;">
  <p>Hi there,</p>
  <p>${escapeHtml(who(e))} added you to the <strong>${escapeHtml(e.workspaceName)}</strong> workspace on AppASO.</p>
  <p><a href="${e.url}" style="display: inline-block; background: #6366f1; color: #ffffff; padding: 10px 18px; border-radius: 8px; text-decoration: none; font-weight: 600;">Open workspace</a></p>
  <p style="color: #6b7280; font-size: 13px;">You can switch workspaces from the workspace menu in the app.</p>
</div>`;
}

export function renderWorkspaceAddedText(e: WorkspaceAddedEmail): string {
  return `Hi there,

${who(e)} added you to the ${e.workspaceName} workspace on AppASO.

Open it here: ${e.url}

You can switch workspaces from the workspace menu in the app.`;
}
