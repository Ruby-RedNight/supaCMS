export const prints = ['lookout', 'coast', 'cabin', 'lake', 'summit'] as const;

export function cover(id: string) {
  const covers: Record<string, (typeof prints)[number]> = {
    'fn-design': 'lookout',
    'fn-preview': 'coast',
    'fn-small': 'cabin',
    'fn-time': 'lake',
    'fn-versions': 'summit',
  };
  const hash = Array.from(id).reduce((sum, c) => sum + c.charCodeAt(0), 0);
  return (
    '/prints/' + (Object.hasOwn(covers, id) ? covers[id] : prints[hash % prints.length]) + '.svg'
  );
}
