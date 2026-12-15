import type { RegisteredBlock } from './registry.js';

export const inputTypes = [
  'text',
  'email',
  'textarea',
  'checkbox',
  'tel',
  'date',
  'number',
  'select',
  'radio',
] as const;
export class FormInputError extends Error {}

/** Only the published field defines the possible answers. */
export function choicesFor(field: RegisteredBlock) {
  if (typeof field.choices !== 'string' || field.choices.length > 4000) return [];
  const items = field.choices
    .split(/\r?\n/)
    .map(item => item.trim())
    .filter(Boolean);
  if (
    items.length > 40 ||
    items.some(item => item.length > 100 || item.includes('\r')) ||
    new Set(items).size !== items.length
  )
    return [];
  return items;
}

// HTML email inputs accept a single DNS label. Validate each label separately.
function email(value: string) {
  const [local, host, ...rest] = value.split('@');
  return (
    !!host &&
    !rest.length &&
    /^[a-z0-9.!#$%&'*+/=?^_\x60{|}~-]+$/i.test(local) &&
    host.split('.').every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part))
  );
}
export function formAnswers(form: RegisteredBlock, answers: unknown) {
  const fields = form.fields as RegisteredBlock[];
  if (
    form.kind !== 'form' ||
    !Array.isArray(fields) ||
    !fields.length ||
    fields.length > 20 ||
    !answers ||
    typeof answers !== 'object' ||
    Array.isArray(answers) ||
    Object.keys(answers).some(k => !fields.some(f => f._key === k))
  )
    throw new FormInputError('Unexpected form fields.');
  return fields.map(f => {
    const raw = Object.hasOwn(answers, f._key) ? (answers as Record<string, unknown>)[f._key] : '';
    if (
      f.kind !== 'input' ||
      !inputTypes.some(t => t === f.type) ||
      typeof f.label !== 'string' ||
      typeof raw !== 'string' ||
      raw.length > (f.type === 'textarea' ? 4000 : 254)
    )
      throw new FormInputError('Invalid field value.');
    const value = raw.trim();
    if (!value && f.required) throw new FormInputError('Complete ' + f.label + '.');
    if (value && f.type === 'email' && !email(value))
      throw new FormInputError('Enter a valid email address.');
    if (f.type === 'checkbox' && value && value !== 'yes')
      throw new FormInputError('Invalid checkbox value.');
    if (f.type === 'radio' || f.type === 'select') {
      const options = choicesFor(f);
      if (!options.length || (value && !options.includes(value)))
        throw new FormInputError('Choose a listed option for ' + f.label + '.');
    }
    if (value && f.type === 'date') {
      const date = new Date(value + 'T00:00:00Z');
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
        value.startsWith('0000') ||
        !Number.isFinite(date.getTime()) ||
        date.toISOString().slice(0, 10) !== value
      )
        throw new FormInputError('Enter a valid date for ' + f.label + '.');
    }
    if (
      value &&
      f.type === 'number' &&
      (!/^-?(?:\d+|\d*\.\d+)(?:[eE][+-]?\d+)?$/.test(value) || !Number.isFinite(Number(value)))
    )
      throw new FormInputError('Enter a valid number for ' + f.label + '.');
    return { _key: f._key, label: f.label, value };
  });
}
