import Link from '@/components/site-link';
import {
  UserRoundCheck,
  Database,
  Images,
  CalendarClock,
  Radio,
} from 'lucide-react';

const workflow = [
  {
    label: 'Sign in',
    service: 'Supabase Auth',
    Icon: UserRoundCheck,
    detail:
      'Map an existing Supabase user to a CMS role. A writer can save a draft while a reviewer holds the right to publish.',
  },
  {
    label: 'Save a draft',
    service: 'Postgres',
    Icon: Database,
    detail:
      'Each save creates a revision in your project. Readers still get the published headline, even as the next version takes shape.',
  },
  {
    label: 'Choose an image',
    service: 'Storage',
    Icon: Images,
    detail:
      'Store images in a private bucket. When a public story goes live, its readers can request short-lived links to the images it uses.',
  },
  {
    label: 'Schedule a release',
    service: 'Cron and Edge Functions',
    Icon: CalendarClock,
    detail:
      'Group the story and its homepage teaser in a release. Cron can call the Edge Function to publish the selected revisions together.',
  },
  {
    label: 'Refresh the page',
    service: 'Realtime',
    Icon: Radio,
    detail:
      'Subscribe to publication changes. Realtime can tell your app when to fetch a fresh copy without sending any draft text.',
  },
];

export function EditorialStack() {
  return (
    <section id="workflow" className="stack">
      <div>
        <h2>Inside your Supabase project</h2>
        <p>
          Follow one story from the writer’s first edit to the reader’s screen.
          Each step uses a service in your project.
        </p>
        <Link href="/docs/quickstart">Set up your project</Link>
      </div>
      <div className="services">
        {workflow.map(({ label, service, detail, Icon }, i) => (
          <details key={service} name="workflow" open={i === 1}>
            <summary>
              <Icon size={19} />
              <strong>{label}</strong>
              <span>{service}</span>
            </summary>
            <p>{detail}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
