import Link from '@/components/site-link';
export default function NotFound() {
  return (
    <main className="wrap intro">
      <p className="eyebrow">404 / NOT FOUND</p>
      <h1 style={{ fontSize: '3rem' }}>That page isn’t here.</h1>
      <p>It may have moved, or the address may be incomplete.</p>
      <Link className="button primary" href="/demo">
        Back to Fieldnotes
      </Link>
    </main>
  );
}
