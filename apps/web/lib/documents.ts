/** The same limit as the API; checked in the browser first so a big file is not sent at all. */
export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;

export const DOCUMENT_TYPES: Record<string, string> = {
  commercial_register: 'السجل التجاري',
  tax_card: 'البطاقة الضريبية',
  other: 'مستند تاني',
};
export const DOCUMENT_STATUS: Record<string, string> = {
  pending: 'مستني المراجعة',
  verified: 'مقبول',
  needs_correction: 'محتاج تصحيح',
  rejected: 'مرفوض',
};
