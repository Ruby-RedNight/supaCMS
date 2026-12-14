import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { SupaCMS } from '@supacms/client';
import { RotateCcw, Focus } from 'lucide-react';
import { errorText } from './types';
import './crop.css';

type Point = { x: number; y: number };
type Size = { width: number; height: number };
type Source = Size & { blob: Blob; url: string };
type Metadata = Record<string, unknown>;
type Props = {
  client: SupaCMS;
  asset: { id: string; mime_type: string; metadata: Metadata };
  busy: boolean;
  cancel: () => void;
  save: (build: () => Promise<{ file: File; metadata: Metadata }>) => Promise<void>;
};
const ratios = [
  ['Original', 0],
  ['Square', 1],
  ['4:5', 4 / 5],
  ['3:2', 3 / 2],
  ['16:9', 16 / 9],
  ['9:16', 9 / 16],
] as const;
const clamp = (v: number, max = 1) => Math.max(0, Math.min(max, v));
const percent = (v: number) => v * 100 + '%';
export function focalPoint(metadata?: Metadata): Point {
  const point = metadata?.focalPoint as Partial<Point> | undefined;
  const valid = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? clamp(n) : 0.5);
  return { x: valid(point?.x), y: valid(point?.y) };
}
// Use integer source coordinates throughout so preview and export agree at the edges.
function framing(source: Size, ratio: number, zoom: number, point: Point) {
  const aspect = ratio || source.width / source.height;
  const width = Math.max(1, Math.round(Math.min(source.width, source.height * aspect) / zoom));
  const height = Math.max(1, Math.round(Math.min(source.height, source.width / aspect) / zoom));
  const x = clamp(Math.round(point.x * source.width - width / 2), source.width - width);
  const y = clamp(Math.round(point.y * source.height - height / 2), source.height - height);
  return { width, height, x, y };
}
async function encode(img: HTMLImageElement, rect: Size & Point, mime: string) {
  const canvas = document.createElement('canvas');
  canvas.width = rect.width;
  canvas.height = rect.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error('This browser could not create an image. Try a smaller crop.');
  ctx.drawImage(img, rect.x, rect.y, rect.width, rect.height, 0, 0, rect.width, rect.height);
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      blob =>
        blob ? resolve(blob) : reject(Error('Could not export this image. Try a smaller crop.')),
      mime,
      0.94,
    ),
  );
}

export function CropEditor({ client, asset, busy, cancel, save }: Props) {
  const [source, set] = useState<Source>();
  const [error, fail] = useState('');
  const [point, move] = useState(() => focalPoint(asset.metadata));
  const [ratio, select] = useState(0);
  const [zoom, scale] = useState(1);
  const [alt, describe] = useState(String(asset.metadata.alt || ''));
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const ac = new AbortController();
    let url = '';
    async function load() {
      const signed = await client.raw('get', '/v1/assets/{id}/url', {
        path: { id: asset.id },
        signal: ac.signal,
      });
      const response = await fetch(signed.url, {
        signal: ac.signal,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      });
      if (!response.ok) throw Error('Unable to read the original file.');
      const blob = await response.blob();
      if (ac.signal.aborted) return;
      const img = new Image();
      url = URL.createObjectURL(blob);
      img.src = url;
      await img.decode();
      if (!ac.signal.aborted)
        set({ width: img.naturalWidth, height: img.naturalHeight, url, blob });
    }
    load().catch(e => {
      if (!ac.signal.aborted) fail('Could not open this image for editing. ' + errorText(e));
    });
    return () => {
      ac.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [client, asset.id]);
  if (!source)
    return (
      <div className="cropEditor">
        {error ? <p role="alert">{error}</p> : <p role="status">Opening image…</p>}
        <button type="button" onClick={cancel}>
          Cancel
        </button>
      </div>
    );
  const rect = framing(source, ratio, zoom, point);
  const cropped = rect.width !== source.width || rect.height !== source.height;
  const tooLarge =
    cropped && (Math.max(rect.width, rect.height) > 8192 || rect.width * rect.height > 16777216);
  const focal = {
    x: clamp((point.x * source.width - rect.x) / rect.width),
    y: clamp((point.y * source.height - rect.y) / rect.height),
  };
  function locate(e: PointerEvent<HTMLDivElement>) {
    if (busy || !e.isPrimary) return;
    const box = e.currentTarget.getBoundingClientRect();
    move({
      x: clamp((e.clientX - box.left) / box.width),
      y: clamp((e.clientY - box.top) / box.height),
    });
  }
  async function output() {
    const blob = cropped ? await encode(image.current!, rect, asset.mime_type) : source!.blob;
    // Object stores may return the original as application/octet-stream.
    const mime = cropped ? blob.type : asset.mime_type;
    const ext = mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : 'png';
    const base = String(asset.metadata.name || asset.id)
      .replace(/\.[^.]+$/, '')
      .replace(/-\d+x\d+$/, '');
    const file = new File([blob], base + '-' + rect.width + 'x' + rect.height + '.' + ext, {
      type: mime,
    });
    return {
      file,
      metadata: {
        ...asset.metadata,
        alt: alt.trim(),
        width: rect.width,
        height: rect.height,
        crop: { asset: asset.id, ...rect },
        focalPoint: focal,
      },
    };
  }
  return (
    <div className="cropEditor">
      <div className="cropColumns">
        <div>
          <div className="cropStage">
            <div
              className="cropSource"
              data-testid="crop-source"
              style={{
                width: 'min(100%, ' + (source.width / source.height) * 42 + 'dvh)',
                aspectRatio: source.width + '/' + source.height,
              }}
              onPointerDown={e => {
                if (e.button !== 0 || busy) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                locate(e);
              }}
              onPointerMove={e => {
                if (e.currentTarget.hasPointerCapture(e.pointerId)) locate(e);
              }}
            >
              <img src={source.url} alt="Original image" draggable={false} ref={image} />
              <div
                className="cropFrame"
                style={{
                  left: percent(rect.x / source.width),
                  top: percent(rect.y / source.height),
                  width: percent(rect.width / source.width),
                  height: percent(rect.height / source.height),
                }}
              />
              <span
                className="cropMarker"
                style={{ left: percent(point.x), top: percent(point.y) }}
              />
            </div>
          </div>
          <p className="cropTip">
            <Focus /> Click or drag to mark the subject. The crop follows your focal point.
          </p>
          <div className="cropAxes">
            {(['x', 'y'] as const).map(axis => (
              <label key={axis}>
                {axis === 'x' ? 'Horizontal' : 'Vertical'}{' '}
                <output>{Math.round(point[axis] * 100)}%</output>
                <input
                  type="range"
                  min={0}
                  max={100}
                  aria-label={axis === 'x' ? 'Horizontal focal point' : 'Vertical focal point'}
                  value={Math.round(point[axis] * 100)}
                  onChange={e => move({ ...point, [axis]: Number(e.target.value) / 100 })}
                />
              </label>
            ))}
          </div>
        </div>
        <div>
          <b>Aspect ratio</b>
          <div className="cropRatios" role="group" aria-label="Aspect ratio">
            {ratios.map(([label, val]) => (
              <button
                type="button"
                key={label}
                aria-pressed={ratio === val}
                onClick={() => select(val)}
              >
                {label}
              </button>
            ))}
          </div>
          <label>
            Zoom <output>{zoom.toFixed(2)}×</output>
            <input
              type="range"
              aria-label="Crop zoom"
              min={1}
              max={4}
              step={0.01}
              value={zoom}
              onChange={e => scale(Number(e.target.value))}
            />
          </label>
          <div className="cropResult">
            <b>Preview</b>
            <small>
              {rect.width} × {rect.height} px
            </small>
          </div>
          <div
            className="cropPreview"
            style={{
              aspectRatio: rect.width + '/' + rect.height,
              width: 'min(100%, ' + (rect.width / rect.height) * 135 + 'px)',
            }}
          >
            <img
              src={source.url}
              alt="Crop preview"
              style={{
                width: percent(source.width / rect.width),
                left: percent(-rect.x / rect.width),
                top: percent(-rect.y / rect.height),
              }}
            />
          </div>
          <label>
            Alt text
            <input type="text" value={alt} onChange={e => describe(e.target.value)} />
          </label>
        </div>
      </div>
      {tooLarge ? (
        <p role="alert">Zoom in to export a crop up to 16 megapixels and 8,192 pixels per side.</p>
      ) : (
        <small>
          Existing entries keep their current version.{' '}
          {cropped ? 'The crop saves as a still image.' : 'The original pixels will be preserved.'}
        </small>
      )}
      <div className="dialogActions">
        <button
          type="button"
          onClick={() => {
            move(focalPoint(asset.metadata));
            scale(1);
            select(0);
          }}
        >
          <RotateCcw /> Reset crop
        </button>
        <button type="button" onClick={cancel}>
          Cancel
        </button>
        <button
          type="button"
          className="primary"
          disabled={tooLarge || busy}
          onClick={() => void save(output)}
        >
          {busy ? 'Saving…' : 'Save new version'}
        </button>
      </div>
    </div>
  );
}
