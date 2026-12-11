'use server';

import { saveTemplate, type TemplateItem } from '../../../../lib/post-hire';
import { staffAct } from '../staff-act';

const lines = (form: FormData, k: string) =>
  String(form.get(k) ?? '')
    .split('\n')
    .map((l) => l.trim().slice(0, 120))
    .filter(Boolean);

export async function templateAction(form: FormData): Promise<void> {
  const items: TemplateItem[] = [
    ...lines(form, 'documents').map((title) => ({ kind: 'document' as const, title, assignee: 'employee' as const, sensitive: true })),
    ...lines(form, 'company').map((title) => ({ kind: 'task' as const, title, assignee: 'company' as const, sensitive: false })),
    ...lines(form, 'manager').map((title) => ({ kind: 'task' as const, title, assignee: 'manager' as const, sensitive: false })),
  ].slice(0, 30);
  await staffAct('/employer/employees/template', (t) => saveTemplate(items, t));
}
