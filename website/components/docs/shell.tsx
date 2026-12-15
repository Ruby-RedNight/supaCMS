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
          <a href="https://github.com/Ruby-RedNight/supaCMS">
            GitHub <ArrowUpRight size={14} />
          </a>
        </nav>
        <SiteTheme />
      </header>
      <div className="developer-layout">
        <aside className="docs-sidebar">
          <p>BUILD WITH SUPACMS</p>
          {guides.map((g: any) => (
            <Link
              key={g.slug}
              aria-current={active === g.slug ? 'page' : undefined}
              href={'/docs/' + g.slug}
            >
              {g.title}
            </Link>
          ))}
          <p>FOR YOUR AGENT</p>
          <a href="/llms.txt">llms.txt ↗</a>
          <a href="/llms-full.txt">Complete plain-text docs ↗</a>
          <a href="/api-index.md">Compact API index ↗</a>
          <a href="/content/published.md">Sample content · Markdown ↗</a>
          <a href="/openapi.json">OpenAPI 3.1 ↗</a>
          <a href="/downloads/supacms-source.tar.gz">Download source</a>
          <a href="/downloads/supacms-client-1.1.1.tgz">Client SDK</a>
          <a href="/downloads/supacms-mcp-1.1.1.tgz">MCP launcher</a>
          <a href="/downloads/supacms-agent-kit.tar.gz">Agent kit</a>
          <a href="/downloads/release-manifest.json">Release manifest</a>
          <a href="/downloads/SHA256SUMS">SHA-256 checksums</a>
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
