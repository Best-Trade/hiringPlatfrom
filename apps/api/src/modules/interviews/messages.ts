/** The SMS texts of this module. No names, no job titles: the page behind the link shows those. */
export const interviewInvitationSms = (url: string): string => `عندك دعوة لمقابلة شغل. اختار الميعاد وأكّده من هنا:\n${url}`;

export const interviewCancelledSms = (): string => 'الشركة لغت ميعاد المقابلة اللي كنت أكدته. هيتواصلوا معاك لو فيه ميعاد جديد.';

export const absenceReplySms = (url: string): string =>
  `الشركة سجلت إنك ماحضرتش المقابلة. لو عندك رد، ابعته خلال 48 ساعة من هنا (مش هيأثر على حصة التقديم):\n${url}`;
