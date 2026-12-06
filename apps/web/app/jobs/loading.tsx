// The loading state of the jobs list (rule G1). Shown while the server asks the API.
export default function Loading() {
  return (
    <main aria-busy="true">
      <h1>الوظايف</h1>
      <p role="status">بنحمّل الوظايف…</p>
    </main>
  );
}
