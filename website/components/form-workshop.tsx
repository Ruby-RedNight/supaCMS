'use client';
import { useState, useRef } from 'react';
import { ArrowUp, ArrowDown, Trash2 } from 'lucide-react';
import {
  formAnswers,
  choicesFor,
  inputTypes,
  FormInputError,
} from '../../packages/client/src/form-values';

type Kind = (typeof inputTypes)[number];
type Field = {
  _key: string;
  kind: 'input';
  type: Kind;
  label: string;
  required: boolean;
  choices?: string;
};
const names: Record<Kind, string> = {
  text: 'Short text',
  textarea: 'Long text',
  checkbox: 'Checkbox',
  email: 'Email',
  tel: 'Telephone',
  select: 'Dropdown',
  radio: 'Radio group',
  number: 'Number',
  date: 'Date',
};
const samples: Record<Kind, string> = {
  text: 'North pier',
  email: 'reader@example.org',
  tel: '555-0102',
  date: '2026-05-18',
  number: '12.5',
  checkbox: 'yes',
  textarea: 'A starfish under the pier.',
  select: '',
  radio: '',
};
const initial: Field[] = [
  {
    _key: 'habitat',
    kind: 'input',
    type: 'select',
    label: 'Where were you?',
    required: true,
    choices: 'Tidal pool\nOpen shore\nDunes',
  },
  {
    _key: 'day',
    kind: 'input',
    type: 'date',
    label: 'Date of visit',
    required: true,
  },
  {
    _key: 'count',
    kind: 'input',
    type: 'number',
    label: 'Water temperature (°C)',
    required: false,
  },
  {
    _key: 'tide',
    kind: 'input',
    type: 'radio',
    label: 'Which way was the tide moving?',
    required: true,
    choices: 'Coming in\nGoing out\nSlack water',
  },
  {
    _key: 'note',
    kind: 'input',
    type: 'textarea',
    label: 'What caught your eye?',
    required: false,
  },
];
function isChoice(type: Kind) {
  return type === 'select' || type === 'radio';
}
function SurveyInput({
  field,
  value,
  set,
}: {
  field: Field;
  value: string;
  set: (v: string) => void;
}) {
  const { label, type, required } = field;
  const title = (label.trim() || 'Untitled') + (required ? ' *' : '');
  const choices = choicesFor(field);
  if (type === 'radio')
    return (
      <fieldset>
        <legend>{title}</legend>
        {choices.map((choice) => (
          <label className="fw-check" key={choice}>
            <input
              type="radio"
              name={field._key}
              required={required}
              checked={value === choice}
              onChange={() => set(choice)}
            />
            {choice}
          </label>
        ))}
        {!required && value && (
          <button onClick={() => set('')}>Clear selection</button>
        )}
      </fieldset>
    );
  if (type === 'checkbox')
    return (
      <label className="fw-check">
        <input
          type="checkbox"
          required={required}
          checked={value === 'yes'}
          onChange={(e) => set(e.target.checked ? 'yes' : '')}
        />
        {title}
      </label>
    );
  return (
    <label>
      {title}
      {type === 'select' ? (
        <select
          value={value}
          required={required}
          onChange={(e) => set(e.target.value)}
        >
          <option value="">Choose an option</option>
          {choices.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      ) : type === 'textarea' ? (
        <textarea
          rows={3}
          required={required}
          maxLength={4000}
          value={value}
          onChange={(e) => set(e.target.value)}
        />
      ) : (
        <input
          type={type}
          autoComplete="off"
          step={type === 'number' ? 'any' : undefined}
          maxLength={254}
          required={required}
          value={value}
          onChange={(e) => set(e.target.value)}
        />
      )}
    </label>
  );
}
export function FormWorkshop() {
  const [fields, setFields] = useState(initial);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [kind, setKind] = useState<Kind>('text');
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState<ReturnType<typeof formAnswers>>();
  const next = useRef(0);
  const form = {
    _key: 'survey',
    kind: 'form',
    heading: 'Shoreline observations',
    fields,
    submitLabel: 'Check answers',
    success: 'Answers validated locally.',
  };
  function clear() {
    setError('');
    setReceipt(undefined);
  }
  function set(key: string, value: string) {
    clear();
    setAnswers({ ...answers, [key]: value });
  }
  function change(rows: Field[]) {
    clear();
    setFields(rows);
  }
  function move(index: number, by: number) {
    const rows = fields.slice();
    rows.splice(index + by, 0, ...rows.splice(index, 1));
    change(rows);
  }
  function check() {
    clear();
    if (
      fields.some(
        (f) => !f.label.trim() || (isChoice(f.type) && !choicesFor(f).length),
      )
    ) {
      setError('Complete every label and check the choices in the builder.');
      return;
    }
    try {
      setReceipt(formAnswers(form, answers));
    } catch (e) {
      setError(e instanceof FormInputError ? e.message : 'Check your answers.');
    }
  }
  return (
    <div className="fw-grid">
      <section>
        <header>
          <h2>01 / Questions</h2>
          <button
            onClick={() => {
              change(initial);
              setAnswers({});
            }}
          >
            Reset
          </button>
        </header>
        <p>
          Open a question to edit its label and rules. The key stays with it
          when you change the order.
        </p>
        {fields.map((field, i) => {
          const key = field._key;
          function edit(values: Partial<Field>) {
            change(
              fields.map((f) => (f === field ? { ...field, ...values } : f)),
            );
          }
          return (
            <div className="fw-row" key={key}>
              <details>
                <summary>
                  {field.label || 'Untitled'}
                  <small>
                    {names[field.type]} · {key}
                  </small>
                </summary>
                <label>
                  Label
                  <input
                    maxLength={90}
                    value={field.label}
                    onChange={(e) => edit({ label: e.target.value })}
                  />
                </label>
                <label className="fw-check">
                  <input
                    type="checkbox"
                    checked={field.required}
                    onChange={(e) => edit({ required: e.target.checked })}
                  />
                  Required
                </label>
                {isChoice(field.type) && (
                  <label>
                    Choices, one per line
                    <textarea
                      rows={4}
                      maxLength={4000}
                      value={field.choices}
                      onChange={(e) => {
                        edit({ choices: e.target.value });
                        set(key, '');
                      }}
                    />
                    <small>
                      1–40 unique choices, up to 100 characters each.
                    </small>
                    {!choicesFor(field).length && (
                      <strong>
                        Check for missing, repeated or oversized choices.
                      </strong>
                    )}
                  </label>
                )}
              </details>
              <div>
                <button
                  disabled={!i}
                  aria-label={'Move ' + key + ' up'}
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp />
                </button>
                <button
                  disabled={i === fields.length - 1}
                  aria-label={'Move ' + key + ' down'}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown />
                </button>
                <button
                  disabled={fields.length <= 1}
                  aria-label={'Remove ' + key}
                  onClick={() => {
                    change(fields.filter((f) => f !== field));
                    const values = { ...answers };
                    delete values[key];
                    setAnswers(values);
                  }}
                >
                  <Trash2 />
                </button>
              </div>
            </div>
          );
        })}
        <div className="fw-add">
          <select
            aria-label="New field type"
            value={kind}
            onChange={(e) => setKind(e.target.value as Kind)}
          >
            {inputTypes.map((type) => (
              <option key={type} value={type}>
                {names[type]}
              </option>
            ))}
          </select>
          <button
            disabled={fields.length >= 20}
            onClick={() =>
              change([
                ...fields,
                {
                  _key: 'q' + ++next.current,
                  kind: 'input',
                  label: names[kind],
                  required: false,
                  type: kind,
                  ...(isChoice(kind) ? { choices: 'Yes\nNo' } : {}),
                },
              ])
            }
          >
            Add field
          </button>
          <small>{fields.length}/20</small>
        </div>
        <details className="fn-inspector">
          <summary>Inspect form JSON</summary>
          <pre>{JSON.stringify(form, null, 2)}</pre>
        </details>
      </section>
      <section>
        <header>
          <h2>02 / Try it</h2>
          <button
            onClick={() => {
              clear();
              setAnswers(
                Object.fromEntries(
                  fields.map((f) => [
                    f._key,
                    isChoice(f.type)
                      ? (choicesFor(f)[0] ?? '')
                      : samples[f.type],
                  ]),
                ),
              );
            }}
          >
            Use sample answers
          </button>
        </header>
        <h3>{form.heading}</h3>
        <p>* Required · Local preview</p>
        {fields.map((f) => (
          <SurveyInput
            key={f._key}
            field={f}
            value={answers[f._key] ?? ''}
            set={(value) => set(f._key, value)}
          />
        ))}
        <button className="fw-submit" onClick={check}>
          {form.submitLabel}
        </button>
        <button
          onClick={() => {
            clear();
            setAnswers({});
          }}
        >
          Clear
        </button>
        <output>{error || (receipt ? form.success : '')}</output>
        {receipt && (
          <div className="fn-inspector">
            <h3>Validated answers</h3>
            <pre>{JSON.stringify(receipt, null, 2)}</pre>
          </div>
        )}
      </section>
    </div>
  );
}
