import { SiteTheme } from './theme';
import Link from '@/components/site-link';
import { Braces, ArrowUpRight } from 'lucide-react';
import { getWebsite } from '@/lib/cms';
export async function DocsShell({
  children,
  active,
}: {
  children: React.ReactNode;
  active?: string;
}) {
  const { guides } = await getWebsite();
  return (
    <div className="developer-site">
      <header className="developer-nav">
        <Link className="wordmark" href="/">
          <Braces size={24} />
          supaCMS <span> / developers</span>
        </Link>
        <nav>
          <Link href="/docs">Guides</Link>
          <Link href="/reference" aria-label="API reference">
            API<span className="long-label"> reference</span>
          </Link>
          <Link href="/playground">Playground</Link>
          <Link href="/demo">
            Fieldnotes <ArrowUpRight size={14} />
          </Link>
          <Link href="https://github.com/Ruby-RedNight/supaCMS">
            GitHub <ArrowUpRight size={14} />
          </Link>
        </nav>
        <SiteTheme />
      </header>
      <div className="developer-layout">
        <aside className="docs-sidebar">
          <p>BUILD WITH SUPACMS</p>
          {guides.map((g) => (
            <Link
              key={g.slug}
              aria-current={active === g.slug ? 'page' : undefined}
              href={'/docs/' + g.slug}
            >
              {g.title}
            </Link>
          ))}
          <p>FOR YOUR AGENT</p>
          <Link href="/llms.txt">llms.txt ↗</Link>
          <Link href="/llms-full.txt">Complete plain-text docs ↗</Link>
          <Link href="/api-index.md">Compact API index ↗</Link>
          <Link href="/content/published.md">Sample content · Markdown ↗</Link>
          <Link href="/openapi.json">OpenAPI 3.1 ↗</Link>
          <Link href="/downloads/supacms-source.tar.gz">Download source</Link>
          <Link href="/downloads/supacms-client-1.1.1.tgz">Client SDK</Link>
          <Link href="/downloads/supacms-mcp-1.1.1.tgz">MCP launcher</Link>
          <Link href="/downloads/supacms-agent-kit.tar.gz">Agent kit</Link>
          <Link href="/downloads/release-manifest.json">Release manifest</Link>
          <Link href="/downloads/SHA256SUMS">SHA-256 checksums</Link>
        </aside>
        <main className="docs-main">{children}</main>
      </div>
      <footer className="developer-footer">
        supaCMS · Independent project · API version 1.1.1{' '}
        <Link href="/docs/production">Deployment boundaries</Link>
      </footer>
    </div>
  );
}
