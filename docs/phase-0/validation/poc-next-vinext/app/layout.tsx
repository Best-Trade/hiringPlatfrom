export default function Root({ children }: { children: React.ReactNode }) {
  return (<html lang="ar" dir="rtl"><body style={{ fontFamily: 'system-ui', margin: 0 }}>{children}</body></html>);
}
