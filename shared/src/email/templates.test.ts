import { describe, expect, it } from "vitest";
import {
  escapeHtml,
  renderPasswordResetEmail,
  renderVerificationEmail,
  renderWorkspaceInviteEmail,
} from "./templates.js";
import { parseEnv } from "../env/parse.js";
import { serverEnvSchema } from "../env/schema.js";

const validEnv = {
  NODE_ENV: "test",
  PORT: "4000",
  WEB_ORIGIN: "http://localhost:5173",
  DATABASE_URL: "postgresql://user:pass@localhost:5432/empulz",
  JWT_ACCESS_SECRET: "a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6",
  JWT_REFRESH_SECRET: "z9y8x7w6v5u4t3s2r1q0p9o8n7m6l5k4",
  APP_ENCRYPTION_KEY: "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
};

describe("Shared email templates & env rules", () => {
  it("escapes HTML in verification, password reset, and workspace invite templates", () => {
    expect(escapeHtml(`<script>"&'</script>`)).toBe(
      "&lt;script&gt;&quot;&amp;&#39;&lt;/script&gt;",
    );

    const v = renderVerificationEmail({
      displayName: `<img src=x onerror=alert(1)>`,
      verificationUrl: "http://localhost:5173/verify-email?token=abc&x=1",
    });
    expect(v.html).not.toContain("<img");
    expect(v.html).toContain("&lt;img src=x onerror=alert(1)&gt;");

    const r = renderPasswordResetEmail({
      displayName: `<b>Bob</b>`,
      resetUrl: "http://localhost:5173/reset-password?token=xyz",
    });
    expect(r.html).not.toContain("<b>Bob</b>");
    expect(r.html).toContain("&lt;b&gt;Bob&lt;/b&gt;");

    const w = renderWorkspaceInviteEmail({
      workspaceName: `<script>Acme</script>`,
      inviterName: `Alice & "Co"`,
      role: `admin'`,
      inviteUrl: "http://localhost:5173/invite/tok",
    });
    expect(w.html).not.toContain("<script>");
    expect(w.html).toContain("&lt;script&gt;Acme&lt;/script&gt;");
    expect(w.html).toContain("Alice &amp; &quot;Co&quot;");
    expect(w.html).toContain("admin&#39;");
  });

  it("enforces RESEND_API_KEY/EMAIL_FROM and REQUIRE_EMAIL_VERIFICATION env rules", () => {
    expect(parseEnv(serverEnvSchema, validEnv).REQUIRE_EMAIL_VERIFICATION).toBe(false);
    expect(
      parseEnv(serverEnvSchema, { ...validEnv, EMAIL_FROM: "noreply@example.com" }).EMAIL_FROM,
    ).toBe("noreply@example.com");

    expect(() => parseEnv(serverEnvSchema, { ...validEnv, RESEND_API_KEY: "re_test_123" })).toThrow(
      /RESEND_API_KEY needs EMAIL_FROM/,
    );

    expect(() =>
      parseEnv(serverEnvSchema, { ...validEnv, REQUIRE_EMAIL_VERIFICATION: "true" }),
    ).toThrow(/REQUIRE_EMAIL_VERIFICATION requires RESEND_API_KEY/);
  });
});
