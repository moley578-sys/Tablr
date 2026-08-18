const FROM =
  process.env.TABLR_FROM_EMAIL ||
  process.env.RESEND_FROM_EMAIL ||
  "Tablr <noreply@tablr.app>";

export async function sendTransactionalEmail(opts: {
  to: string;
  subject: string;
  text: string;
  html?: string;
}): Promise<{ sent: boolean; error?: string }> {
  const to = opts.to.trim().toLowerCase();
  if (!to) return { sent: false, error: "missing recipient" };

  const resendKey = process.env.RESEND_API_KEY;
  if (resendKey) {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: FROM,
          to: [to],
          subject: opts.subject,
          text: opts.text,
          html: opts.html || `<p>${opts.text.replace(/\n/g, "<br/>")}</p>`,
        }),
      });
      if (!res.ok) {
        const body = await res.text();
        return { sent: false, error: body.slice(0, 300) };
      }
      return { sent: true };
    } catch (e) {
      return {
        sent: false,
        error: e instanceof Error ? e.message : "email failed",
      };
    }
  }

  console.warn(
    `[email] skipped "${opts.subject}" to ${to} — set RESEND_API_KEY to send mail`,
  );
  return { sent: false, error: "email provider not configured" };
}
