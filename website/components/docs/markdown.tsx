import type { ReactNode } from 'react';
export function Inline({ text }: { text: string }) {
  return text.split(/(`[^`]+`|\[[^\]]+\]\([^)]+\))/g).map((s, i) => {
    if (s.startsWith('`')) return <code key={i}>{s.slice(1, -1)}</code>;
    const link = s.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (link && /^(https?:\/\/|\/(?!\/))/.test(link[2]))
      return (
        <a key={i} href={link[2]}>
          {link[1]}
        </a>
      );
    return s;
  });
}
export function Markdown({ text }: { text: string }) {
  const lines = text.split('\n'),
    nodes: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    if (line.startsWith('```')) {
      const lang = line.slice(3);
      const code = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```'))
        code.push(lines[i++]);
      i++;
      nodes.push(
        <div className="docs-code" key={i}>
          <span>{lang || 'text'}</span>
          <pre>
            <code>{code.join('\n')}</code>
          </pre>
        </div>,
      );
      continue;
    }
    const h = line.match(/^(#{1,4}) (.+)$/);
    if (h) {
      const id = h[2].toLowerCase().replace(/[^a-z0-9]+/g, '-');
      nodes.push(
        h[1].length <= 2 ? (
          <h2 id={id} key={i}>
            {h[2]}
          </h2>
        ) : (
          <h3 id={id} key={i}>
            {h[2]}
          </h3>
        ),
      );
      i++;
      continue;
    }
    if (/^[-*] /.test(line)) {
      const items = [];
      while (i < lines.length && /^[-*] /.test(lines[i]))
        items.push(lines[i++].slice(2));
      nodes.push(
        <ul key={i}>
          {items.map((s, j) => (
            <li key={j}>
              <Inline text={s} />
            </li>
          ))}
        </ul>,
      );
      continue;
    }
    const paragraph = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#|```|[-*] )/.test(lines[i])
    )
      paragraph.push(lines[i++]);
    if (!paragraph.length) paragraph.push(lines[i++]);
    nodes.push(
      <p key={i}>
        <Inline text={paragraph.join(' ')} />
      </p>,
    );
  }
  return <div className="docs-prose">{nodes}</div>;
}
