import Link from '@/components/site-link';
import { getWebsite } from '@/lib/cms';
import { ApiExamples } from '@/components/api-examples';
import { PreviewEditor } from '@/components/preview-editor';
import { EditorialStack } from '@/components/editorial-stack';
import { Braces, Download, ArrowUpRight } from 'lucide-react';
import { SiteTheme } from '@/components/docs/theme';
import './preview.css';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const { home, features } = await getWebsite();
  return (
    <div className="launch">
      <header>
        <Link href="/" className="brand">
          <Braces size={30} />
          supaCMS
        </Link>
        <nav aria-label="Main">
          <Link href="/docs">Docs</Link>
          <Link href="/reference" aria-label="API reference">
            API<span className="long-label"> reference</span>
          </Link>
          <Link href="/demo">Fieldnotes</Link>
          <Link href="/docs/release">Downloads</Link>
          <Link href="https://github.com/Ruby-RedNight/supaCMS">
            GitHub <ArrowUpRight size={14} />
          </Link>
        </nav>
        <SiteTheme />
      </header>
      <main>
        <section className="lead">
          <div>
            <Link className="edition-link" href="/docs/release">
              Open source · Developer preview 1.1.1
            </Link>
            <h1>
              {home.hero_first} {home.hero_second}
            </h1>
            <p>{home.hero_description}</p>
            <div className="start-links">
              <Link href="#start">Get started</Link>
              <Link href="#try">Try the editor</Link>
            </div>
          </div>
          <div id="try" tabIndex={-1}>
            <PreviewEditor />
            <p className="caption">
              Interactive sample. Changes stay in this tab and reset on reload.
            </p>
          </div>
        </section>
        <EditorialStack />
        <section id="start" className="walk">
          <div>
            <h2>Run Studio locally</h2>
            <p>
              Download and extract the 1.1.1 source. Open the supacms folder and
              run the preview with Node 24 and npm.
            </p>
            <pre>
              <code>npm run preview</code>
            </pre>
            <p>
              Open the printed link and edit <em>A slower kind of travel</em>.
              Studio runs a temporary local database. Press Ctrl+C to discard
              it.
            </p>
            <Link href="/downloads/supacms-source.tar.gz">
              <Download size={17} />
              Download 1.1.1 source
            </Link>
            <Link href="/docs/studio">Studio walkthrough</Link>
          </div>
          <Link
            href="/prints/studio.png"
            aria-label="View full-size Studio screenshot"
          >
            <picture>
              <img
                src="/prints/studio.png"
                width="1340"
                height="840"
                loading="lazy"
                alt="Studio’s article fields and Ridgeline preview side by side"
              />
            </picture>
          </Link>
        </section>
        <section className="guide">
          <div>
            <h2>{home.system_title}</h2>
            <p>
              See how a shared menu, a story and an author profile fit together
              in Fieldnotes, the sample publication.
            </p>
            <Link href="/demo/blocks">Explore rendered blocks</Link>
            <Link href="/demo/slideshow">Follow a proposal</Link>
            <Link href="/demo/library">Browse the sample journal</Link>
          </div>
          <details open>
            <summary>Browse all {features.length} feature guides</summary>
            <div>
              {features.map((feature: { route: string; title: string }) => (
                <Link key={feature.route} href={feature.route}>
                  {feature.title}
                </Link>
              ))}
            </div>
          </details>
        </section>
        <section id="api" className="api-section">
          <div>
            <h2>{home.api_title}</h2>
            <p>{home.api_description}</p>
            <Link href="/openapi.json">OpenAPI contract</Link>
            <Link href="/llms.txt">Agent documentation</Link>
            <Link href="/playground">Playground</Link>
          </div>
          <ApiExamples />
        </section>
      </main>
      <footer>
        Self-hosted developer preview. Hosted production validation is pending.
        Independent of Supabase.{' '}
        <Link href="https://github.com/Ruby-RedNight/supaCMS/releases/tag/v1.1.1">
          Release notes on GitHub <ArrowUpRight size={14} />
        </Link>
      </footer>
    </div>
  );
}
