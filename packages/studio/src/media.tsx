import { useEffect, useState } from 'react';
import { File, Upload, Folder, Crop } from 'lucide-react';
import './media.css';
import { CropEditor, focalPoint } from './crop';
import type { SupaCMS } from '@supacms/client';
import { errorText, text } from './types';
import { Modal } from './releases';
import { usePage } from './hub';

type Asset = {
  id: string;
  family_id?: string | null;
  mime_type: string;
  size: number;
  metadata: Record<string, unknown>;
};
type Props = { client: SupaCMS; can: (s: string) => boolean; pick?: (id: string) => void };
const name = (a: Asset) => String(a.metadata.name || a.id);
export function ImageAsset({
  client,
  id,
  metadata,
  alt,
}: {
  client: SupaCMS;
  id: string;
  alt?: string;
  metadata?: Asset['metadata'];
}) {
  const [details, update] = useState<Asset>();
  useEffect(() => {
    if (metadata) return;
    const ac = new AbortController();
    client
      .raw('get', '/v1/assets/{id}', { path: { id }, signal: ac.signal })
      .then(data => {
        if (!ac.signal.aborted) update(data);
      })
      .catch(() => {});
    return () => ac.abort();
  }, [client, id, metadata]);
  const meta = metadata ?? (details?.id === id ? details.metadata : undefined);
  const focal = focalPoint(meta);
  const [url, set] = useState('');
  useEffect(() => {
    const ac = new AbortController();
    set('');
    client
      .raw('get', '/v1/assets/{id}/url', { path: { id }, signal: ac.signal })
      .then(r => {
        if (!ac.signal.aborted) set(r.url);
      })
      .catch(() => {});
    return () => ac.abort();
  }, [client, id]);
  return url ? (
    <img
      src={url}
      alt={alt ?? (metadata ? '' : String(meta?.alt || ''))}
      style={{ objectPosition: focal.x * 100 + '% ' + focal.y * 100 + '%' }}
      referrerPolicy="no-referrer"
    />
  ) : (
    <File />
  );
}
async function uploadFile(
  client: SupaCMS,
  file: File,
  metadata: Asset['metadata'],
): Promise<Asset> {
  if (!file.size || file.size > 52428800) throw Error('Choose a non-empty file up to 50 MiB.');
  const mime_type = file.type || 'application/octet-stream';
  const { id } = await client.raw('post', '/v1/assets', {
    body: { size: file.size, mime_type, metadata: { ...metadata, name: file.name } },
    idempotencyKey: crypto.randomUUID(),
  });
  const { signedUrl } = await client.raw('post', '/v1/assets/{id}/upload-url', {
    path: { id },
    body: {},
  });
  const response = await fetch(signedUrl, {
    method: 'PUT',
    body: file,
    headers: { 'Content-Type': mime_type },
    credentials: 'omit',
    redirect: 'error',
  });
  if (!response.ok) throw Error('Upload failed for ' + file.name);
  return client.raw('post', '/v1/assets/{id}/finalize', {
    path: { id },
    body: {},
    idempotencyKey: crypto.randomUUID(),
  });
}
export function Media({ client, can, pick }: Props) {
  const [version, reload] = useState(0),
    [q, search] = useState(''),
    [busy, wait] = useState(false),
    [error, fail] = useState(''),
    [folder, group] = useState(''),
    [alt, describe] = useState('');
  async function upload(files: File[]) {
    wait(true);
    fail('');
    try {
      for (const file of files) {
        await uploadFile(client, file, { folder: folder.trim(), alt });
      }
      search('');
      describe('');
    } catch (e) {
      fail(errorText(e));
    } finally {
      wait(false);
      reload(v => v + 1);
    }
  }
  return (
    <section className="media">
      {!pick && (
        <div className="heading">
          <h1>Media library</h1>
        </div>
      )}
      {can('asset:write') && (
        <details open={busy || undefined}>
          <summary>
            <Upload /> Upload files
          </summary>
          <div className="commands">
            <input
              placeholder="Folder"
              aria-label="Folder"
              value={folder}
              onChange={e => group(e.target.value)}
            />
            <input
              placeholder="Alt text"
              aria-label="Alt text"
              value={alt}
              onChange={e => describe(e.target.value)}
            />
            <input
              type="file"
              aria-label="Choose files"
              multiple
              disabled={busy}
              onChange={e => {
                void upload(Array.from(e.target.files || []));
                e.target.value = '';
              }}
            />
          </div>
        </details>
      )}
      {busy && <p role="status">Uploading…</p>}
      {error && <p role="alert">{error}</p>}
      <input
        type="search"
        aria-label="Search media"
        placeholder="Filter by name, folder or ID"
        value={q}
        onChange={e => search(e.target.value)}
      />
      <Assets
        refresh={() => reload(v => v + 1)}
        key={version}
        client={client}
        can={can}
        pick={pick}
        q={q}
      />
    </section>
  );
}
function Assets({ client, can, pick, q, refresh }: Props & { q: string; refresh: () => void }) {
  const feed = usePage<Asset>(client, '/v1/assets', { state: 'ready' });

  const [selected, open] = useState<Asset>();
  const [folder, browse] = useState<string | null>(null);
  const path = (a: Asset) => String(a.metadata.folder || '').trim();
  const folders = [...new Set(feed.rows.map(path))].sort();
  const matches = feed.rows.filter(
    a =>
      (folder === null || path(a) === folder) &&
      (name(a) + ' ' + a.id + ' ' + path(a)).toLowerCase().includes(q.toLowerCase()),
  );
  return (
    <>
      {folders.some(Boolean) && (
        <div className="mediaFolders" role="group" aria-label="Browse folders">
          <button type="button" aria-pressed={folder === null} onClick={() => browse(null)}>
            All files
          </button>
          {folders.map(f => (
            <button type="button" key={f} aria-pressed={folder === f} onClick={() => browse(f)}>
              <Folder />
              {f || 'Unfiled'}
            </button>
          ))}
        </div>
      )}
      {feed.more && <small>Search and folders cover loaded files.</small>}
      <div className="tiles">
        {matches.map(a => (
          <button
            type="button"
            key={a.id}
            onClick={() => {
              if (pick) pick(a.id);
              else open(a);
            }}
          >
            {a.mime_type.startsWith('image/') ? (
              <ImageAsset client={client} id={a.id} metadata={a.metadata} />
            ) : (
              <File />
            )}
            <b>{name(a)}</b>
            <small>
              {String(a.metadata.folder || a.mime_type)} · {Math.ceil(a.size / 1024)} KB
            </small>
          </button>
        ))}
      </div>
      {feed.tail ||
        (!matches.length && (
          <p>{q ? 'No matches.' : 'No files yet. Upload an image to use it in an entry.'}</p>
        ))}

      {selected && (
        <Details
          original={selected}
          client={client}
          can={can}
          close={changed => {
            open(undefined);
            if (changed) refresh();
          }}
        />
      )}
    </>
  );
}
type Family = { version: number; items: Asset[] };
function Details({
  client,
  can,
  original,
  close,
}: Props & { original: Asset; close: (changed: boolean) => void }) {
  const [asset, open] = useState(original),
    [family, set] = useState<Family>(),
    [busy, wait] = useState(false),
    [usage, show] = useState(''),
    [error, fail] = useState(''),
    [changed, mark] = useState(false);
  const [editing, edit] = useState(false);
  const [id] = useState(() => original.family_id || crypto.randomUUID());
  const route = '/v1/asset-families/{id}';
  const path = { id };
  useEffect(() => {
    if (!original.family_id) {
      set({ version: 0, items: [original] });
      return;
    }
    const ac = new AbortController();
    client
      .raw('get', route, { path: { id }, signal: ac.signal })
      .then(data => {
        if (ac.signal.aborted) return;
        if (!data.items.some((a: Asset) => a.id === original.id))
          throw Error(
            'This file is missing from the returned family. Refresh the library before adding versions.',
          );
        set(data);
      })
      .catch(e => {
        if (ac.signal.aborted) return;
        fail(errorText(e));
      });
    return () => ac.abort();
  }, [client, id, original]);
  async function replace(build: () => Promise<{ file: File; metadata: Asset['metadata'] }>) {
    if (!family || busy) return;
    wait(true);
    fail('');
    const append = (asset: string, expected_version: number) =>
      client.raw('put', route, {
        path,
        body: { asset, expected_version },
        idempotencyKey: crypto.randomUUID(),
      });
    let added: Asset | undefined;
    try {
      const { file, metadata } = await build();
      if (!file.size || file.size > 52428800) throw Error('Choose a non-empty file up to 50 MiB.');
      let version = family.version;
      if (!version) {
        mark(true);
        version = (await append(original.id, 0)).version;
        set({ ...family, version });
      }
      added = await uploadFile(client, file, metadata);
      mark(true);
      const result = await append(added.id, version);
      set({ version: result.version, items: [...family.items, added] });
      open(added);
      edit(false);
      show('');
    } catch (e) {
      if (added) {
        set(undefined);
        edit(false);
      }
      fail(
        (added
          ? 'Uploaded ' + added.id + ' separately. Reopen this family to check its versions. '
          : '') + errorText(e),
      );
    } finally {
      wait(false);
    }
  }
  if (editing)
    return (
      <Modal
        title="Crop and focal point"
        close={() => {
          edit(false);
          fail('');
        }}
        busy={busy}
      >
        <CropEditor
          client={client}
          asset={asset}
          busy={busy}
          cancel={() => {
            edit(false);
            fail('');
          }}
          save={replace}
        />
        {busy && <p role="status">Saving version…</p>}
        {error && <p role="alert">{error}</p>}
      </Modal>
    );
  return (
    <Modal title={name(asset)} close={() => close(changed)} busy={busy}>
      <div className="mediaDetail">
        {asset.mime_type.startsWith('image/') ? (
          <ImageAsset client={client} id={asset.id} metadata={asset.metadata} />
        ) : (
          <File />
        )}
        {family &&
          family.version < 100 &&
          can('asset:write') &&
          ['image/jpeg', 'image/webp', 'image/png'].includes(asset.mime_type) && (
            <button
              type="button"
              className="cropOpen"
              onClick={() => {
                fail('');
                edit(true);
              }}
            >
              <Crop /> Crop and focal point
            </button>
          )}
        <p>
          {asset.id} · {asset.mime_type} · {asset.size} bytes
        </p>
        <details>
          <summary>File metadata</summary>
          <pre>{text(asset.metadata)}</pre>
        </details>
        {family && (
          <>
            <div className="mediaFolders" role="group" aria-label="File versions">
              {family.items.map((v, i) => (
                <button
                  key={v.id}
                  aria-pressed={v.id === asset.id}
                  onClick={() => {
                    open(v);
                    show('');
                  }}
                >
                  Version {i + 1}
                </button>
              ))}
            </div>
            {can('asset:write') &&
              (family.version >= 100 ? (
                <p>This family has reached the 100 versions Studio can display.</p>
              ) : (
                <label>
                  Upload new version
                  <input
                    type="file"
                    onChange={e => {
                      const f = e.target.files?.[0];
                      if (f) {
                        const { crop, focalPoint, width, height, ...metadata } = asset.metadata;
                        void replace(async () => ({ file: f, metadata }));
                      }
                      e.target.value = '';
                    }}
                  />
                  <small>
                    Existing entries keep their current files. Choose the new version in an entry to
                    use it.
                  </small>
                </label>
              ))}
          </>
        )}
        {busy && <p role="status">Working…</p>}
        {error && <p role="alert">{error}</p>}
        {can('admin') && (
          <button
            onClick={async () => {
              wait(true);
              try {
                show(
                  text(
                    (await client.raw('get', '/v1/assets/{id}/usage', { path: { id: asset.id } }))
                      .items,
                  ),
                );
              } catch (e) {
                show(errorText(e));
              } finally {
                wait(false);
              }
            }}
          >
            Check usage
          </button>
        )}
        {usage && <pre>{usage}</pre>}
      </div>
    </Modal>
  );
}
