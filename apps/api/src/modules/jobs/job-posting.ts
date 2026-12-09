import type { PublicJobColumns } from '../../shared/presenters.js';

const EMPLOYMENT: Record<string, string> = {
  full_time: 'FULL_TIME',
  part_time: 'PART_TIME',
  freelance: 'CONTRACTOR',
  internship: 'INTERN',
};

/**
 * schema.org JobPosting for search engines (Google for Jobs). Google requires the hiring organisation, so a confidential job
 * (no company name) gets null rather than a posting that breaks the rules. The salary is included only when the company shows it.
 */
export function jobPosting(r: PublicJobColumns, url: string): Record<string, unknown> | null {
  if (r.company_name === null) return null;
  const posting: Record<string, unknown> = {
    '@context': 'https://schema.org/',
    '@type': 'JobPosting',
    title: r.title,
    description: r.description,
    datePosted: r.published_at === null ? undefined : new Date(r.published_at).toISOString(),
    validThrough: r.expires_at === null ? undefined : new Date(r.expires_at).toISOString(),
    employmentType: EMPLOYMENT[r.employment_type] ?? 'OTHER',
    hiringOrganization: { '@type': 'Organization', name: r.company_name },
    jobLocation: {
      '@type': 'Place',
      address: { '@type': 'PostalAddress', addressLocality: r.city, addressRegion: r.area ?? undefined, addressCountry: 'EG' },
    },
    directApply: true,
    url,
  };
  if (r.workplace === 'remote') {
    posting.jobLocationType = 'TELECOMMUTE';
    posting.applicantLocationRequirements = { '@type': 'Country', name: 'Egypt' };
  }
  if (r.salary_min !== null) {
    posting.baseSalary = {
      '@type': 'MonetaryAmount',
      currency: 'EGP',
      value: { '@type': 'QuantitativeValue', minValue: r.salary_min, maxValue: r.salary_max ?? r.salary_min, unitText: 'MONTH' },
    };
  }
  return JSON.parse(JSON.stringify(posting)) as Record<string, unknown>; // drops the undefined keys
}

/** Ready links for each channel, with UTM tags so applications can be traced to where the job was shared. */
export function shareLinks(webBaseUrl: string, slug: string): Record<string, string> {
  const channels: Array<[string, string]> = [
    ['facebook', 'social'],
    ['instagram', 'social'],
    ['linkedin', 'social'],
    ['whatsapp', 'messaging'],
    ['telegram', 'messaging'],
    ['sms', 'sms'],
    ['other', 'referral'],
  ];
  const out: Record<string, string> = {};
  for (const [source, medium] of channels) {
    const q = new URLSearchParams({ utm_source: source, utm_medium: medium, utm_campaign: `job_${slug}` });
    out[source] = `${webBaseUrl}/jobs/${encodeURIComponent(slug)}?${q.toString()}`;
  }
  return out;
}
