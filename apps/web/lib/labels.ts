// Arabic labels for the codes the API sends. A code we do not know is shown as it is rather than hidden.
const EMPLOYMENT: Record<string, string> = { full_time: 'دوام كامل', part_time: 'دوام جزئي', freelance: 'عمل حر', internship: 'تدريب' };
const WORKPLACE: Record<string, string> = { onsite: 'من مقر الشركة', remote: 'عن بُعد', hybrid: 'هجين' };
const BASIS: Record<string, string> = { net: 'صافي', gross: 'إجمالي' };

export const employmentLabel = (code: string): string => EMPLOYMENT[code] ?? code;
export const workplaceLabel = (code: string): string => WORKPLACE[code] ?? code;

const money = new Intl.NumberFormat('ar-EG', { maximumFractionDigits: 0 });

export function salaryLabel(s: { min: number; max: number; basis: string } | null | undefined): string | null {
  if (!s) return null;
  const range = s.min === s.max ? money.format(s.min) : `من ${money.format(s.min)} إلى ${money.format(s.max)}`;
  return `${range} جنيه (${BASIS[s.basis] ?? s.basis})`;
}
