import { BRAND_NAME } from "../constants/brand.js";

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function renderVerificationEmail(params: {
  displayName: string;
  verificationUrl: string;
  brandName?: string;
}): { subject: string; text: string; html: string } {
  const brand = params.brandName ?? BRAND_NAME;
  const subject = `Verify your ${brand} email address`;
  const text = [
    `Hi ${params.displayName},`,
    "",
    `Welcome to ${brand}! Verify your email address by visiting the link below:`,
    params.verificationUrl,
    "",
    "This verification link expires in 24 hours.",
    "If you did not create an account, you can safely ignore this email.",
  ].join("\n");

  const safeBrand = escapeHtml(brand);
  const safeName = escapeHtml(params.displayName);
  const safeUrl = escapeHtml(params.verificationUrl);

  const html = `<!doctype html>
<html lang="en">
  <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #111827; background: #f9fafb; padding: 24px;">
    <div style="max-width: 520px; margin: 0 auto; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 24px;">
      <h1 style="margin: 0 0 12px; font-size: 20px; color: #111827;">${safeBrand}</h1>
      <p style="margin: 0 0 16px; font-size: 14px; line-height: 1.5;">Hi ${safeName},</p>
      <p style="margin: 0 0 20px; font-size: 14px; line-height: 1.5;">
        Confirm your email address by clicking the button below:
      </p>
      <p style="margin: 0 0 20px;">
        <a href="${safeUrl}" style="display: inline-block; background: #2563eb; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 10px 18px; border-radius: 8px;">
          Verify Email Address
        </a>
      </p>
      <p style="margin: 0 0 12px; font-size: 12px; color: #6b7280; word-break: break-all;">
        Or paste this link into your browser: ${safeUrl}
      </p>
      <p style="margin: 0; font-size: 12px; color: #6b7280;">
        This link expires in 24 hours.
      </p>
    </div>
  </body>
</html>`;

  return { subject, text, html };
}

export function renderPasswordResetEmail(params: {
  displayName: string;
  resetUrl: string;
  brandName?: string;
}): { subject: string; text: string; html: string } {
  const brand = params.brandName ?? BRAND_NAME;
  const subject = `Reset your ${brand} password`;
  const text = [
    `Hi ${params.displayName},`,
    "",
    `We received a request to reset your ${brand} password. Choose a new password using the link below:`,
    params.resetUrl,
    "",
    "This reset token expires in 1 hour.",
    "If you did not request this password reset, please ignore this email or contact support.",
  ].join("\n");

  const safeBrand = escapeHtml(brand);
  const safeName = escapeHtml(params.displayName);
  const safeUrl = escapeHtml(params.resetUrl);

  const html = `<!doctype html>
<html lang="en">
  <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #111827; background: #f9fafb; padding: 24px;">
    <div style="max-width: 520px; margin: 0 auto; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 24px;">
      <h1 style="margin: 0 0 12px; font-size: 20px; color: #111827;">${safeBrand}</h1>
      <p style="margin: 0 0 16px; font-size: 14px; line-height: 1.5;">Hi ${safeName},</p>
      <p style="margin: 0 0 20px; font-size: 14px; line-height: 1.5;">
        We received a request to reset your password. Click the button below to choose a new password:
      </p>
      <p style="margin: 0 0 20px;">
        <a href="${safeUrl}" style="display: inline-block; background: #2563eb; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 10px 18px; border-radius: 8px;">
          Reset Password
        </a>
      </p>
      <p style="margin: 0 0 12px; font-size: 12px; color: #6b7280; word-break: break-all;">
        Or paste this link into your browser: ${safeUrl}
      </p>
      <p style="margin: 0 0 8px; font-size: 12px; color: #6b7280;">
        This reset token expires in 1 hour.
      </p>
      <p style="margin: 0; font-size: 12px; color: #6b7280;">
        If you did not request this password reset, please ignore this email or contact support.
      </p>
    </div>
  </body>
</html>`;

  return { subject, text, html };
}

export function renderWorkspaceInviteEmail(params: {
  workspaceName: string;
  inviterName: string;
  role: string;
  inviteUrl: string;
  brandName?: string;
}): { subject: string; text: string; html: string } {
  const brand = params.brandName ?? BRAND_NAME;
  const subject = `${params.inviterName} invited you to join ${params.workspaceName} on ${brand}`;
  const text = [
    `Hi,`,
    "",
    `${params.inviterName} has invited you to join the "${params.workspaceName}" workspace on ${brand} as ${params.role}.`,
    "",
    "Accept Invitation:",
    params.inviteUrl,
    "",
    "This invitation expires in 7 days.",
    "If you were not expecting this invitation, you can safely ignore this email.",
  ].join("\n");

  const safeBrand = escapeHtml(brand);
  const safeWorkspace = escapeHtml(params.workspaceName);
  const safeInviter = escapeHtml(params.inviterName);
  const safeRole = escapeHtml(params.role);
  const safeUrl = escapeHtml(params.inviteUrl);

  const html = `<!doctype html>
<html lang="en">
  <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #111827; background: #f9fafb; padding: 24px;">
    <div style="max-width: 520px; margin: 0 auto; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 24px;">
      <h1 style="margin: 0 0 12px; font-size: 20px; color: #111827;">${safeBrand}</h1>
      <p style="margin: 0 0 16px; font-size: 14px; line-height: 1.5;">
        <strong>${safeInviter}</strong> has invited you to join <strong>${safeWorkspace}</strong> as <strong>${safeRole}</strong>.
      </p>
      <p style="margin: 0 0 20px;">
        <a href="${safeUrl}" style="display: inline-block; background: #2563eb; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 10px 18px; border-radius: 8px;">
          Accept Invitation
        </a>
      </p>
      <p style="margin: 0 0 12px; font-size: 12px; color: #6b7280; word-break: break-all;">
        Or paste this link into your browser: ${safeUrl}
      </p>
      <p style="margin: 0 0 8px; font-size: 12px; color: #6b7280;">
        This invitation expires in 7 days.
      </p>
      <p style="margin: 0; font-size: 12px; color: #6b7280;">
        If you were not expecting this invitation, you can safely ignore this email.
      </p>
    </div>
  </body>
</html>`;

  return { subject, text, html };
}

export function renderNotificationEmail(params: {
  senderName: string;
  workspaceName: string;
  channelName: string;
  messagePreview: string;
  attachmentNames?: string[];
  openUrl: string;
  brandName?: string;
}): { subject: string; text: string; html: string } {
  const brand = params.brandName ?? BRAND_NAME;
  const trimmed = params.messagePreview.trim();
  const truncatedPreview = trimmed.length > 500 ? `${trimmed.slice(0, 497)}...` : trimmed;
  const attachments = (params.attachmentNames ?? []).filter((n) => n.trim().length > 0);
  const footer =
    "This is an automated email, please do not reply. Mute the channel to stop these emails.";

  const subject = `${params.senderName} in #${params.channelName} (${params.workspaceName})`;
  const textLines = [
    `${params.senderName} posted in #${params.channelName} (${params.workspaceName}):`,
    "",
  ];
  if (truncatedPreview) {
    textLines.push(truncatedPreview, "");
  }
  if (attachments.length > 0) {
    textLines.push(`Attachments: ${attachments.join(", ")}`, "");
  }
  textLines.push(`Open in ${brand}: ${params.openUrl}`, "", footer);
  const text = textLines.join("\n");

  const safeBrand = escapeHtml(brand);
  const safeSender = escapeHtml(params.senderName);
  const safeWorkspace = escapeHtml(params.workspaceName);
  const safeChannel = escapeHtml(params.channelName);
  const safePreview = escapeHtml(truncatedPreview);
  const safeUrl = escapeHtml(params.openUrl);
  const safeFooter = escapeHtml(footer);
  const attachmentsHtml =
    attachments.length > 0
      ? `<p style="margin: 0 0 16px; font-size: 13px; color: #374151;"><strong>Attachments:</strong> ${attachments
          .map((n) => escapeHtml(n))
          .join(", ")}</p>`
      : "";
  const previewHtml = safePreview
    ? `<blockquote style="margin: 0 0 16px; padding: 12px 14px; background: #f3f4f6; border-left: 3px solid #2563eb; border-radius: 6px; font-size: 14px; line-height: 1.5; white-space: pre-wrap;">${safePreview}</blockquote>`
    : "";

  const html = `<!doctype html>
<html lang="en">
  <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #111827; background: #f9fafb; padding: 24px;">
    <div style="max-width: 520px; margin: 0 auto; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 24px;">
      <h1 style="margin: 0 0 12px; font-size: 18px; color: #111827;">${safeBrand}</h1>
      <p style="margin: 0 0 14px; font-size: 14px; line-height: 1.5;">
        <strong>${safeSender}</strong> in <strong>#${safeChannel}</strong> (${safeWorkspace})
      </p>
      ${previewHtml}
      ${attachmentsHtml}
      <p style="margin: 0 0 20px;">
        <a href="${safeUrl}" style="display: inline-block; background: #2563eb; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 10px 18px; border-radius: 8px;">
          Open in ${safeBrand}
        </a>
      </p>
      <p style="margin: 0; font-size: 12px; color: #6b7280;">
        ${safeFooter}
      </p>
    </div>
  </body>
</html>`;

  return { subject, text, html };
}
