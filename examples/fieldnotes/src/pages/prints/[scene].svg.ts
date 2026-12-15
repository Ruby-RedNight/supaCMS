import { prints } from '../../lib/prints';

export const prerender = true;
export function getStaticPaths() {
  return prints.map(scene => ({ params: { scene } }));
}

// The landscape prints use seven inks, from sky through foreground.
const inks = {
  lookout: ['#ffe8b9', '#ff884e', '#edb36f', '#96aaa0', '#417a77', '#185056', '#092f37'],
  coast: ['#bee1e2', '#fff2c2', '#87bdc6', '#5198aa', '#37778f', '#214b68', '#142f48'],
  cabin: ['#ffcc96', '#fff1b5', '#e5955e', '#bd6344', '#83463b', '#583338', '#351f30'],
  lake: ['#e0dcfa', '#ffb278', '#b7acd7', '#9088b9', '#675d93', '#423c6c', '#262c50'],
  summit: ['#d4e4c5', '#ff975f', '#a3c197', '#719f85', '#497e70', '#22574f', '#153837'],
};

export function GET({ params: { scene } }: { params: { scene: keyof typeof inks } }) {
  const [sky, sun, far, middle, near, wood, black] = inks[scene];
  let seed = prints.indexOf(scene) + 1;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const repeat = (n: number, draw: (i: number) => string) =>
    Array.from({ length: n }, (_, i) => draw(i)).join('');
  const water = scene === 'lake' || scene === 'coast';
  const ridge = (color: string, points: number[], trees = 0) => {
    const height = (x: number) => {
      const index = (x * (points.length - 1)) / 1000,
        i = Math.floor(index);
      return points[i] + ((points[i + 1] ?? points[i]) - points[i]) * (index - i);
    };
    const slope = repeat(251, i => `${4 * i},${Math.round(height(i * 4) + random() * 6)} `);
    const forest = trees
      ? repeat(165, i => {
          const x = Math.round(i * 6.1),
            size = Math.round(trees * (0.2 + random() ** 2));
          return `<use href="#pine" transform="translate(${x} ${Math.round(height(x)) + 7}) scale(${size / 1000})"/>`;
        })
      : '';
    return `<g fill="${color}"><polygon points="0,600 ${slope}1000,600"/>${forest}</g>`;
  };
  const landmark = {
    cabin: '',
    summit: '',
    lookout: `<g transform="translate(685 390)" fill="${black}" stroke="${black}">
      <path d="M-61 0L-36 -156H36L61 0M-36 -156L48 -80H-48L55 -2M36 -156L-48 -80L48 -80L-55 -2" stroke-width="6" fill="none"/>
      <path d="M-71 -160H71V-151H-71ZM-50 -161V-209H50V-161M-65 -208L0 -236L65 -208Z"/>
      <path d="M-69 -157V-181H69V-157M0 -230V-270M-7 -258H7" stroke-width="3" fill="none"/>
      ${repeat(6, i => `<rect x="${i * 15 - 44}" y="-202" width="12" height="21" fill="${i < 4 ? sky : sun}"/>`)}
      ${repeat(15, i => `<path d="M${i * 9 - 63} -180v20" stroke-width="2"/>`)}
      <path d="M-65 -148L27 -86H-29L56 -24" fill="none" stroke-width="4"/>
    </g>`,
    coast: `<g transform="translate(703 404)" fill="${black}"><path fill="#fff4d7" d="M-40 0L-20 -174H20L40 0Z"/><path fill="#dd5836" d="M-28 -106H28L33 -66H-33Z"/><path d="M-32 -170H32V-181H-32ZM-21 -181V-216H21V-181M-31 -216L0 -243L31 -216ZM-6 -23V-50H6V-23"/><path fill="${sun}" d="M-14 -189V-212H14V-189Z"/></g>`,
    lake: `<g transform="translate(540 475)"><path fill="${black}" d="M-83 -12H88L60 9H-55ZM-3 -15V-210H2V-15Z"/><path fill="#fff2cf" d="M-10 -25H-72L-10 -189ZM11 -25V-170Q64 -85 73 -25Z"/></g>`,
  }[scene];
  // Close-up studies for the cabin and notebook pieces.
  const studies = {
    cabin: `<rect width="1000" height="600" fill="#e79058"/>
      <g transform="rotate(-26 500 300)" fill="#ffe4a6" stroke="#422c27" stroke-width="9">
        <path fill="#422c27" d="M175 304H893V404H836V361H795V412H745V354H175Z"/>
        <path d="M175 243H893V343H836V300H795V351H745V293H175Z"/>
        <path d="M400 263H868" stroke-width="5"/>
        <circle cx="292" cy="270" r="133"/><circle cx="292" cy="270" r="111"/>
        <circle cx="232" cy="270" r="31" fill="#e79058"/>
        <text x="286" y="317" fill="#422c27" stroke="none" font-family="Georgia,serif" font-weight="bold" font-size="142">6</text>
        <path d="M231 272C90 273 49 210 -5 108" fill="none" stroke-width="16"/>
      </g>`,
    summit: `<rect width="1000" height="600" fill="#bed5ba"/>
      <g transform="rotate(12 500 300)">
        <path fill="#173839" d="M189 92H801V552H189Z"/>
        <path fill="#fff9da" d="M200 70Q350 44 500 99Q660 44 788 69V514Q650 480 500 535Q350 480 200 514Z"/>
        <path stroke="#a09272" stroke-width="4" d="M500 99V535"/>
        ${repeat(10, i => `<path d="M244 ${134 + i * 36}q115 -9 215 17M540 ${150 + i * 36}q110 -30 217 -17" stroke="#bac8b6" stroke-width="3" fill="none"/>`)}
        <path d="M245 284l71 -116 29 60 32 -35 80 110M254 347q104 -46 181 13t-160 30" stroke="#244f4b" stroke-width="6" fill="none"/>
        <path fill="#df5432" d="M570 575V492L855 106L912 147L630 532Z"/>
        <path fill="#173839" d="M570 575L570 511L615 544Z"/>
      </g>`,
  };
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 600">
    <defs>
      <linearGradient id="sky" x2="0" y2="1"><stop stop-color="${sky}"/><stop offset=".64" stop-color="#fff3cf"/></linearGradient>
      <filter id="grain"><feTurbulence type="fractalNoise" baseFrequency=".54" numOctaves="3" stitchTiles="stitch"/></filter>
      <path id="pine" d="M0 -1000L-50 -810L-22 -823L-96 -646L-49 -664L-138 -474L-80 -490L-172 -277L-106 -301L-213 -58L-19 -92V0H19V-92L201 -61L115 -302L173 -272L70 -500L137 -464L54 -668L96 -631L26 -832L52 -812Z"/>
    </defs>
    ${
      scene in studies
        ? studies[scene as keyof typeof studies]
        : `<path fill="url(#sky)" d="M0 0H1000V600H0Z"/>
    <circle cx="${scene === 'lookout' ? 485 : 385}" cy="198" r="104" fill="${sun}"/>
    <g fill="#fff9df" opacity=".76">${repeat(16, () => `<ellipse cx="${Math.round(random() * 1000)}" cy="${Math.round(55 + random() * 210)}" rx="${Math.round(25 + random() * 120)}" ry="${Math.round(1 + random() * 3)}"/>`)}</g>
    <path d="M292 130q12 -2 21 8q7 -13 22 -15M347 93q10 1 16 9q8 -10 17 -10M370 154q8 -1 14 6q6 -9 15 -10" fill="none" stroke="${wood}" stroke-width="4"/>
    ${ridge(far, [320, 260, 303, 256, 226, 280, 252, 218, 255, 212, 165, 227, 184])}
    ${ridge(middle, [290, 315, 278, 246, 294, 315, 299, 262, 278, 223, 194])}
    ${ridge(near, [290, 267, 313, 359, 327, 305, 271, 265, 217], 21)}
    ${water ? `<rect y="358" width="1000" height="242" fill="${middle}"/>${repeat(95, () => `<rect x="${Math.floor(random() * 1000)}" y="${Math.floor(360 + random() * 240)}" width="${Math.round(random() * 95)}" height="3" fill="${sky}" opacity=".6"/>`)}` : ridge(wood, [340, 322, 357, 386, 410, 375, 364, 313, 302], 45)}
    ${landmark}
    ${ridge(black, water ? [520, 557, 620, 630, 620, scene === 'coast' ? 385 : 610, 365, 425, 380] : [418, 445, 510, 490, 439, 390, 364, 404, 362, 321], water ? 0 : 25)}
    <g fill="${black}">${repeat(42, i => {
      if (scene === 'lookout' && i < 21) return '';
      const x = i < 21 ? i * 10 : 810 + (i - 21) * 10;
      return `<use href="#pine" transform="translate(${x} ${water ? 632 : x < 300 ? 510 : 425}) scale(${(0.07 + (random() * 0.35 * Math.abs(x - 500)) / 500).toFixed(3)})"/>`;
    })}</g>`
    }
    <rect width="100%" height="100%" filter="url(#grain)" opacity=".24" style="mix-blend-mode:multiply"/>
  </svg>`;
  return new Response(svg, { headers: { 'Content-Type': 'image/svg+xml' } });
}
