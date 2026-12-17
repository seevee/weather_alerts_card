import DOMPurify from 'dompurify';

// Kept out of utils.ts on purpose. The addHook() call below is a module side
// effect, so any bundle that imports this file carries DOMPurify whole (~30 KB)
// whether it sanitizes or not. The editor imports utils.ts and never renders
// alert text; only the card imports this.

const ALERT_HTML_TAGS = ['a', 'b', 'br', 'em', 'i', 'li', 'ol', 'p', 'strong', 'ul'];

// Enforce safe link attributes after sanitization
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
});

export function sanitizeAlertHtml(text: string): string {
  if (!text) return '';
  return DOMPurify.sanitize(text, {
    ALLOWED_TAGS: ALERT_HTML_TAGS,
    ALLOWED_ATTR: ['href'],
  });
}
