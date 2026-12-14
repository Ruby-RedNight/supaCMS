// Original scalable cover prints for the ephemeral Ridgeline dataset.
import { memo, useId } from 'react';
const palettes: Record<string, string[]> = {
  'Alpine lake': [
    '#93c6ce',
    '#ffe0ac',
    '#ff985e',
    '#91a9b3',
    '#537991',
    '#28546a',
    '#146158',
    '#083e3c',
    '#082e32',
    '#76bab4',
  ],
  'Amber coast': [
    '#f6ab74',
    '#ffdf9b',
    '#fff1bd',
    '#e7905d',
    '#bc6250',
    '#883e46',
    '#723443',
    '#492e40',
    '#332c39',
    '#edab7f',
  ],
  'Blue hour': [
    '#667db6',
    '#fac4b7',
    '#ffcf9c',
    '#948abb',
    '#59679d',
    '#36497d',
    '#293f66',
    '#182c53',
    '#111e39',
    '#8899c6',
  ],
  'Pine valley': [
    '#c2d5a9',
    '#ffe2a7',
    '#f48a48',
    '#9fa881',
    '#718a6f',
    '#3d6a5d',
    '#275346',
    '#20453c',
    '#143631',
    '#90b8a0',
  ],
};
export const Landscape = memo(function Landscape({
  cover,
  small = false,
}: {
  cover: string;
  small?: boolean;
}) {
  const key = useId().replaceAll(':', '');
  const p = palettes[cover] || palettes['Alpine lake'];
  let seed = cover.length;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  function ridge(points: number[], noise: number) {
    let d = 'M0 ' + points[0];
    for (let x = 2; x <= 800; x += 2) {
      const t = (x / 800) * (points.length - 1),
        a = Math.floor(t);
      d +=
        'L' +
        x +
        ' ' +
        Math.round(
          points[a] +
            ((points[a + 1] ?? points[a]) - points[a]) * (t - a) +
            noise * (rand() - 0.5) +
            Math.sin(x * 0.15) * noise * 0.35,
        );
    }
    return d + 'V460H0Z';
  }
  const trees = (count: number, level: number, size: number, color: string) =>
    Array.from({ length: count }, (_, i) => {
      const x = rand() * 800,
        d = Math.abs(x - 425) / 425,
        y = level - 145 * d * d + rand() * 18,
        h = size * (0.16 + rand()) * (0.15 + d * d);
      if (level === 345 && x > 135 && x < 665) return null;
      return (
        <path
          key={i}
          fill={color}
          transform={`translate(${x} ${y}) scale(${h / 100})`}
          d="M0-100L-7-68L-4-70L-12-48L-8-50L-16-25L-10-28L-21-1H21L10-28L16-25L8-50L12-48L4-70L7-68Z"
        />
      );
    });
  return (
    <svg
      viewBox="0 0 800 440"
      preserveAspectRatio="xMidYMid slice"
      width="100%"
      height="100%"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={key + 'sky'} x2="0%" y2="100%">
          <stop stopColor={p[0]} />
          <stop offset=".62" stopColor={p[1]} />
        </linearGradient>
        <filter id={key + 'grain'}>
          <feTurbulence
            type="fractalNoise"
            baseFrequency=".46"
            numOctaves="3"
            stitchTiles="stitch"
          />
        </filter>
      </defs>
      <rect width="800" height="440" fill={`url(#${key}sky)`} />
      <circle cx={cover === 'Amber coast' ? 250 : 542} cy="115" r="62" fill={p[2]} />
      <path fill={p[3]} d={ridge([110, 144, 109, 159, 126, 179, 122, 160, 197, 115, 161], 10)} />
      <path
        fill={p[4]}
        d={ridge([130, 145, 188, 125, 70, 128, 158, 192, 215, 162, 126, 82, 120], 8)}
      />
      <path
        fill="#fff5d9"
        d="M200 125L267 68 334 127 300 109 311 127 271 94 254 123 255 100 226 135 238 106ZM668 128L733 80 790 114 738 96 747 115 717 100 707 120 708 107Z"
      />
      <path fill={p[5]} d={ridge([102, 140, 166, 197, 177, 210, 230, 207, 161, 165, 126], 6)} />
      <path fill={p[6]} d={ridge([156, 190, 185, 221, 235, 256, 221, 207, 190, 136], 6)} />
      {trees(220, 263, 43, p[6])}
      <rect y="262" width="800" height="180" fill={p[9]} />
      <path fill={p[1]} opacity=".6" d="M480 263H603L527 271H561L438 293 497 275H451L550 266Z" />
      {Array.from({ length: 60 }, (_, i) => (
        <rect
          key={i}
          x={rand() * 800}
          y={264 + rand() * 140}
          height={rand() * 2}
          width={rand() * 100}
          fill={i % 2 ? p[1] : p[5]}
          opacity=".5"
        />
      ))}
      <path fill={p[7]} d="M0 171Q140 226 283 283L0 290ZM800 166L540 301 800 318Z" />
      {trees(125, 345, 115, p[7])}
      <path fill={p[8]} d={ridge([234, 295, 324, 353, 397, 369, 382, 334, 282, 206], 9)} />
      {trees(95, 419, 200, p[8])}
      <path
        d="M392 98q8-3 13 4q5-9 13-8 M435 79q6-1 9 3q5-6 10-5 M433 110q5 0 8 4q4-5 9-5"
        fill="none"
        stroke={p[8]}
        strokeWidth="2.5"
      />
      {!small && (
        <rect
          width="800"
          height="440"
          filter={`url(#${key}grain)`}
          opacity=".19"
          style={{ mixBlendMode: 'multiply' }}
        />
      )}
    </svg>
  );
});
