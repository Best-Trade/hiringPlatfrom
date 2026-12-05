import { jwtVerify } from 'jose';
import { z } from 'zod';

const uuid = z.string().uuid();
export const ClaimsSchema = z.discriminatedUnion('actor_kind', [
  z.object({ actor_kind: z.literal('candidate'), sub: uuid, candidate_id: uuid }),
  // دور الموظف مابيتاخدش من التوكن: بيتقرا من الداتابيز (staff_users) في كل طلب
  z.object({ actor_kind: z.literal('staff'), sub: uuid, company_id: uuid }),
  z.object({ actor_kind: z.literal('admin'), sub: uuid }),
]);
export type Claims = z.infer<typeof ClaimsSchema>;

export async function verifyToken(token: string, secret: string): Promise<Claims> {
  const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), { algorithms: ['HS256'] });
  return ClaimsSchema.parse(payload);   // توكن ناقص أو بنوع تاني = يترفض
}
