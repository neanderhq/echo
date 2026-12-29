type EmailLink = { label: string; url: string };
/** Typed into the page the person came from, where a link would open somewhere else. */
type EmailCode = { code: string };
/** The company, and the address of its logo when it has one. */
export type EmailBrand = { name: string; logo?: string };
type EmailLayout = {
  brand: EmailBrand;
  heading: string;
  message: string;
  action: EmailLink | EmailCode;
  footer: string | EmailLink;
  preview?: string;
};

function escapeHtml(value: string) {
  return value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
    .replaceAll('"','&quot;').replaceAll("'",'&#39;');
}

export function emailHtml({brand, heading, message, action, footer, preview}: EmailLayout) {
  const preheader = preview
    ? `<span style="display:none;max-height:0;overflow:hidden;mso-hide:all">${escapeHtml(preview)}</span>`
    : '';
  const body = preview
    ? `<span style="overflow-wrap:anywhere;word-wrap:break-word">${escapeHtml(message)}</span>`
    : escapeHtml(message);
  const footerContent = typeof footer === 'string'
    ? escapeHtml(footer)
    : `<a href="${escapeHtml(footer.url)}" style="color:#171717">${escapeHtml(footer.label)}</a>`;

  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1"></head>
    <body style="margin:0;background:#f5f5f5;color:#0a0a0a;font-family:Arial,sans-serif">${preheader}
      <div style="padding:24px 16px">
        <div style="max-width:520px;margin:auto;padding:24px;background:#ffffff;border:1px solid #e5e5e5;border-radius:12px">
          <p style="margin:0 0 20px;color:#171717;font-weight:bold;overflow-wrap:anywhere;word-wrap:break-word">${brand.logo ? `<img src="${escapeHtml(brand.logo)}" alt="" height="28" style="height:28px;max-width:140px;vertical-align:middle;margin-right:10px;border-radius:6px">` : ''}${escapeHtml(brand.name)}</p>
          <h1 style="font-size:24px;line-height:1.25;margin:0 0 12px;overflow-wrap:anywhere">${escapeHtml(heading)}</h1>
          <p style="margin:0 0 22px;line-height:1.5">${body}</p>
          ${'code' in action ? `<p style="margin:0;font-size:28px;font-weight:bold;letter-spacing:4px">${escapeHtml(action.code)}</p>` : `<a href="${escapeHtml(action.url)}" style="display:inline-block;border-radius:6px;background:#171717;color:#fafafa;padding:12px 16px;font-weight:bold">${escapeHtml(action.label)}</a>`}
          <p style="font-size:14px;line-height:1.5;border-top:1px solid #e5e5e5;margin:24px 0 0;padding-top:16px">
            ${footerContent}</p>
        </div>
      </div>
    </body></html>`;
}

export function accountEmail(subject: string, introduction: string, action: EmailLink | EmailCode, brand: EmailBrand = { name: 'Neander Customer Feedback' }) {
  const footer = 'If you did not request this, you can ignore this email.';
  return {
    text: introduction + '\n\n' + ('code' in action ? action.code : action.url) + '\n\n' + footer,
    html: emailHtml({brand,heading:subject,message:introduction,preview:introduction,action,footer}),
  };
}
