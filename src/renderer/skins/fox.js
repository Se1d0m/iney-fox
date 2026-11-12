// Скин «Иней»: белый лисёнок-песец (вариант C, принят пользователем 24.10).
// Скин можно заменить: другой файл с тем же globalThis.IneySkin и своим CSS.
// Части помечены классами fx-*, позу задаёт атрибут data-pose у <svg> (см. fox.css).
// Позы: sleeping, idle, accepted, thinking, searching, working, waiting, done, error.

(function () {
  const OL = '#262a3a'; // контур
  const BASE = '#f7f9fd'; // шерсть
  const SH = '#dde5f0'; // тень
  const SH2 = '#c7d3e4'; // глубокая тень
  const PAW = '#262a35'; // чёрные лапы
  const PAWL = '#3a3f4e'; // блик на чёрном
  const OUT = (w = 1.4) => `stroke="${OL}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"`;

  const defs = `<defs>
    <linearGradient id="fx-ear" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#363b4d"/><stop offset=".2" stop-color="#454b5f"/><stop offset=".26" stop-color="#f6f8fc"/><stop offset="1" stop-color="#eef3f9"/></linearGradient>
    <linearGradient id="fx-earin" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#555a6c"/><stop offset=".24" stop-color="#8f7f92"/><stop offset=".4" stop-color="#efc8d5"/><stop offset="1" stop-color="#f7dde6"/></linearGradient>
    <linearGradient id="fx-tail" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#f7f9fd"/><stop offset=".5" stop-color="#e6edf5"/><stop offset=".76" stop-color="#a3b8d5"/><stop offset="1" stop-color="#6b86b1"/></linearGradient>
    <linearGradient id="fx-tail-curl" x1="1" y1="0" x2="0" y2="0"><stop offset="0" stop-color="#f7f9fd"/><stop offset=".55" stop-color="#e6edf5"/><stop offset=".84" stop-color="#a3b8d5"/><stop offset="1" stop-color="#6b86b1"/></linearGradient>
    <linearGradient id="fx-iris" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#173f86"/><stop offset=".45" stop-color="#2f7fd8"/><stop offset="1" stop-color="#a4e0ff"/></linearGradient>
    <radialGradient id="fx-glowgrad"><stop offset="0" stop-color="#f0b35a" stop-opacity=".5"/><stop offset="1" stop-color="#f0b35a" stop-opacity="0"/></radialGradient>
    <clipPath id="fx-ec-69"><ellipse cx="69" cy="73.4" rx="6.4" ry="7.6"/></clipPath>
    <clipPath id="fx-ec-91"><ellipse cx="91" cy="73.4" rx="6.4" ry="7.6"/></clipPath>
  </defs>`;

  // ---------- Голова ----------
  const earShape = () => {
    const s = 0.72;
    return `<g transform="rotate(-18 70 60) matrix(${s} 0 0 ${s} ${66 * (1 - s)} ${58 * (1 - s)})">
      <path d="M53 66 C 36 52 26 22 30 -8 C 52 2 75 24 81 54 Z" fill="url(#fx-ear)" ${OUT(1.9)}/>
      <path d="M58 57 C 45 45 37 22 37.5 2 C 53 12 69 29 74 50 Z" fill="url(#fx-earin)"/>
      <path d="M60 60 Q55 50 46 44 Q56 45 61 51 Q60 42 55 33 Q65 40 67 51 Q69 45 68 39 Q74 46 73 56 Z" fill="#fbfcfe"/>
    </g>`;
  };
  const ears = `<g class="fx-ear fx-ear-l"><g class="fx-twitch">${earShape()}</g></g>
    <g class="fx-ear fx-ear-r"><g class="fx-twitch"><g transform="matrix(-1 0 0 1 160 0)">${earShape()}</g></g></g>`;

  // Глаз: белок, радужка со зрачком смотрят в нужную сторону (fx-look), «стрелка» у внешнего угла.
  const eye = (x, side) => {
    const o = x - side * 7.4;
    return `<g class="fx-eye" style="transform-origin:${x}px 73px">
      <ellipse cx="${x}" cy="73.4" rx="6.4" ry="7.6" fill="#fff"/>
      <g clip-path="url(#fx-ec-${x})"><g class="fx-look">
        <ellipse cx="${x + side * 0.4}" cy="73.8" rx="5.4" ry="6.9" fill="url(#fx-iris)"/>
        <ellipse cx="${x + side * 0.4}" cy="74.6" rx="2.6" ry="3.6" fill="#0e1a33"/>
        <ellipse cx="${x - 1.8}" cy="70.6" rx="2.4" ry="2.1" fill="#fff"/>
        <circle cx="${x + 2.2}" cy="77" r="1.1" fill="#fff"/>
      </g></g>
      <ellipse cx="${x}" cy="73.4" rx="6.4" ry="7.6" fill="none" ${OUT(1)}/>
      <path d="M${x + side * 6.6} 70 Q${x} 62.4 ${o} 68.4 L${o - side * 4.4} 66.6 Q${o - side * 1.8} 70.2 ${o + side * 0.6} 71 Q${x} 65.6 ${x + side * 6.2} 71.2 Z" fill="${OL}"/>
    </g>`;
  };
  const happyEye = (x, side) => `<path d="M${x - 6.4} 73.5 Q${x} 65 ${x + 6.4} 73.5" stroke="${OL}" stroke-width="2.6" fill="none" stroke-linecap="round"/><path d="M${x - side * 7.4} 70.5 l${-side * 4} -2" stroke="${OL}" stroke-width="2" stroke-linecap="round"/>`;
  const sleepEye = (x, side) => `<path d="M${x - 6} 74 Q${x} 78.6 ${x + 6} 74" stroke="${OL}" stroke-width="2.2" fill="none" stroke-linecap="round"/><path d="M${x - side * 6} 74 l${-side * 3} -1.6" stroke="${OL}" stroke-width="1.8" stroke-linecap="round"/>`;

  const HEAD = 'M80 46 C 96 46 106 55 107 67 C 112 71 116 77 117.5 83 C 113 81 109.5 81 106.5 82 C 108.5 85 108.5 88 107.5 91 C 102.5 89 98.5 90 95.5 92 C 90.5 97 85.5 99 80 99 C 74.5 99 69.5 97 64.5 92 C 61.5 90 57.5 89 52.5 91 C 51.5 88 51.5 85 53.5 82 C 50.5 81 47 81 42.5 83 C 44 77 48 71 53 67 C 54 55 64 46 80 46 Z';
  const headBase = `
    <path d="${HEAD}" fill="${BASE}" ${OUT()}/>
    <path d="M64.5 92 C 69.5 97 74.5 99 80 99 C 85.5 99 90.5 97 95.5 92 C 90 94 85 95 80 95 C 75 95 70 94 64.5 92 Z" fill="${SH}"/>
    <path d="M53 67 C 48 71 44 77 42.5 83 C 46 81 49 80.5 51.5 81 C 50 76 51 71 53 67 Z" fill="${SH}"/>
    <path d="M107 67 C 112 71 116 77 117.5 83 C 114 81 111 80.5 108.5 81 C 110 76 109 71 107 67 Z" fill="${SH}"/>
    <path d="M73 50 Q76 53 75.5 57 M87 50 Q84 53 84.5 57" stroke="${SH2}" stroke-width="1.2" fill="none" stroke-linecap="round"/>
    <ellipse cx="62" cy="83" rx="4.6" ry="2.4" fill="#ffb3c6" opacity=".5"/><ellipse cx="98" cy="83" rx="4.6" ry="2.4" fill="#ffb3c6" opacity=".5"/>`;
  const nose = `<path class="fx-nose" d="M77.2 83.4 Q80 82.4 82.8 83.4 Q82 86 80 86.6 Q78 86 77.2 83.4 Z" fill="${OL}"/>`;
  const smile = `<path d="M76 87.2 Q78 89.6 80 87.6 Q82 89.6 84 87.2" stroke="${OL}" stroke-width="1.3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;

  const head = `<g class="fx-head">
    ${ears}${headBase}
    <g class="fx-brows" stroke="${SH2}" stroke-width="2.2" stroke-linecap="round"><path d="M61 63.6 L73.4 60.2"/><path d="M99 63.6 L86.6 60.2"/></g>
    <g class="fx-eyes">${eye(69, 1)}${eye(91, -1)}</g>
    <g class="fx-eyes-happy">${happyEye(69, 1)}${happyEye(91, -1)}</g>
    ${nose}
    <g class="fx-smile">${smile}</g>
    <g class="fx-mouth-open"><path d="M75.6 88.4 Q80 87.4 84.4 88.4 Q83.4 94 80 94 Q76.6 94 75.6 88.4 Z" fill="#4a2a36" ${OUT(1)}/><ellipse cx="80" cy="92.2" rx="2.4" ry="1.3" fill="#ff93ad"/></g>
    <path class="fx-frown" d="M75.5 90.6 Q80 87 84.5 90.6" stroke="${OL}" stroke-width="1.4" fill="none" stroke-linecap="round"/>
    <g class="fx-sniff" stroke="#9fb3cc" stroke-width="1.3" fill="none" stroke-linecap="round">
      <path d="M71 83 q-3.4 0.8 -6 -0.8"/><path d="M71 87 q-3.4 1.6 -6.6 0.8"/><path d="M89 83 q3.4 0.8 6 -0.8"/><path d="M89 87 q3.4 1.6 6.6 0.8"/>
    </g>
  </g>`;

  // ---------- Тело ----------
  // Передняя лапа: плечо, локоть, тонкое запястье, ступня с пальчиками, чёрный «чулок».
  const LEG = 'M62.5 104 C 58.5 112 59 122 62.5 128 C 64.6 132 66 136 66 141 C 65.6 145 62.6 147.6 62.6 150.6 C 62.6 153.4 66 153.8 70.4 153.8 C 74.8 153.8 78 153.4 77.8 150.6 C 77.6 147.6 74.8 145 74.4 141 C 74.2 135 76.6 128 77.6 120 C 78.2 114 78 108 77.4 103 Z';
  const frontLeg = (mirror) => `<g${mirror ? ' transform="matrix(-1 0 0 1 160 0)"' : ''}>
    <clipPath id="fx-legclip-${mirror ? 'r' : 'l'}"><path d="${LEG}"/></clipPath>
    <path d="${LEG}" fill="${BASE}"/>
    <g clip-path="url(#fx-legclip-${mirror ? 'r' : 'l'})">
      <path d="M58 108 C 59 118 61 126 66 134 C 63.6 126 63.6 116 65.6 106 Z" fill="${SH}"/>
      <path d="M58 138.4 Q66 135.2 74 137.4 Q78 138 82 136.6 V158 H58 Z" fill="${PAW}"/>
      <path d="M67.4 142 Q66.6 146 64.8 149.4" stroke="${PAWL}" stroke-width="1.6" fill="none" stroke-linecap="round"/>
    </g>
    <path d="${LEG}" fill="none" ${OUT()}/>
    <path d="M67.4 153.6 V150.4 M72.6 153.6 V150.4" stroke="#6a7084" stroke-width="1.1" stroke-linecap="round"/>
  </g>`;
  const tube = (d) => `<path d="${d}" stroke="${OL}" stroke-width="12.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="${d}" stroke="${BASE}" stroke-width="9.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;

  const body = `
    <path d="M63 114 C 50 116 41.5 128 42 140 C 42.4 148 47 152.6 55 153 L 66 153 C 63.5 140 63 126 63 114 Z" fill="${BASE}" ${OUT()}/>
    <path d="M44 138 C 44.6 147 49 151.6 56 152 C 52 148 49.5 142 50 134 Z" fill="${SH}"/>
    <path d="M97 114 C 110 116 118.5 128 118 140 C 117.6 148 113 152.6 105 153 L 94 153 C 96.5 140 97 126 97 114 Z" fill="${BASE}" ${OUT()}/>
    <path d="M47 134 Q52 128 59 128 M113 134 Q108 128 101 128" stroke="${SH2}" stroke-width="1.2" fill="none" stroke-linecap="round"/>
    <path d="M44 153.8 C 43 150.4 45.4 147.8 50 147.6 C 55 147.4 59 149 59.4 151.4 C 59.6 153 58.8 153.8 57 153.8 Z" fill="${PAW}" ${OUT()}/>
    <path d="M116 153.8 C 117 150.4 114.6 147.8 110 147.6 C 105 147.4 101 149 100.6 151.4 C 100.4 153 101.2 153.8 103 153.8 Z" fill="${PAW}" ${OUT()}/>
    <path d="M49 153.6 v-2.6 M53.6 153.6 v-2.8 M111 153.6 v-2.6 M106.4 153.6 v-2.8" stroke="#6a7084" stroke-width="1.1" stroke-linecap="round"/>
    <path d="M80 97 C 93 97 99 108 99.5 122 C 100 138 96 152 80 153 C 64 152 60 138 60.5 122 C 61 108 67 97 80 97 Z" fill="${BASE}" ${OUT()}/>
    <path d="M61 122 C 61 138 65 150 74 152.6 C 70 144 69.5 132 71 120 Z" fill="${SH}"/>
    <path d="M77 128 C 78 138 78 146 77.4 153 M83 128 C 82 138 82 146 82.6 153" stroke="${SH2}" stroke-width="1.6" fill="none" stroke-linecap="round"/>
    <g class="fx-keyboard">
      <path d="M44 145.6 L116 145.6 L122 156 L38 156 Z" fill="#33405a" ${OUT(1.2)}/>
      <path d="M48 149 H112 M45.6 152.6 H114.4" stroke="#6f7f99" stroke-width="1.5" stroke-dasharray="4 2.4"/>
    </g>
    <g class="fx-leg fx-leg-l">${frontLeg(false)}</g>
    <g class="fx-leg fx-leg-r">${frontLeg(true)}</g>
    <path d="M64 92 Q66 101 62.6 108 Q68 106 70.6 112.6 Q73.6 108 76.6 115.6 Q79 110 80 116.4 Q81 110 83.4 115.6 Q86.4 108 89.4 112.6 Q92 106 97.4 108 Q94 101 96 92 Q88 98 80 98 Q72 98 64 92 Z" fill="#fbfcfe" ${OUT()}/>
    <path d="M69 103 Q71.6 107 70.8 111 M80 103.6 v7.4 M91 103 Q88.4 107 89.2 111" stroke="${SH}" stroke-width="1.4" fill="none" stroke-linecap="round"/>`;

  // Машет лапой: согнута в локте, поднята к щеке, видны подушечки.
  const pawWave = `<g class="fx-paw-wave">
    ${tube('M91 106 C 98 110 103.6 111 104.8 104 C 105.6 98 105 92 104 86')}
    <g class="fx-wave">
      <path d="M99 99 C 98.6 92 98.4 86 99 81 C 99.6 76 102 73.6 104.6 73.6 C 107.4 73.6 109.8 76 110.2 81 C 110.6 86 110.4 92 110 99 Z" fill="${PAW}" ${OUT()}/>
      <ellipse cx="104.6" cy="85.5" rx="3.2" ry="2.6" fill="#59607a"/>
      <circle cx="101.6" cy="79.6" r="1.3" fill="#59607a"/><circle cx="104.6" cy="78" r="1.3" fill="#59607a"/><circle cx="107.6" cy="79.6" r="1.3" fill="#59607a"/>
    </g>
  </g>`;
  // Думает: лапка у подбородка.
  const pawChin = `<g class="fx-paw-chin">
    ${tube('M91 107 C 100 113 104 106 98 100')}
    <ellipse cx="94" cy="99.6" rx="6.6" ry="5.2" fill="${PAW}" transform="rotate(-28 94 99.6)" ${OUT()}/>
    <path d="M90 97.6 q1 -1.6 2.4 -2.2 M93.6 95.6 q1.4 -1 2.8 -1" stroke="#59607a" stroke-width="1.1" stroke-linecap="round"/>
  </g>`;

  // Хвост: объёмный, кончик серо-голубой с прядями.
  const tail = `<g class="fx-tail"><g class="fx-tail-sway">
    <path d="M94 153 C 118 158 148 150 154 126 C 157 113 154 101 147 92 C 149 102 145.6 108 142 110 C 144.6 99 141 90 134.6 84.6 C 136.4 96 133 105 128.6 110 C 128 101 125 95 120.6 92 C 125 106 122 120 113 130 C 107 136 100 139 94 140 Z" fill="url(#fx-tail)" ${OUT()}/>
    <path d="M100 152 C 120 154 140 146 147 130 C 140 140 124 146 104 147 Z" fill="${SH}" opacity=".9"/>
    <path d="M145 116 Q149 124 148 133 M136 120 Q140 128 138 136 M124 134 Q132 136 138 132" stroke="#b6c7dc" stroke-width="1.3" fill="none" stroke-linecap="round"/>
  </g></g>`;

  // Спит: свернулся клубком, голова на хвосте.
  const curl = `<g class="fx-curl"><g class="fx-curl-breath">
    <path d="M52 154 C 44 140 56 121 84 119 C 112 117 136 124 142 138 C 146 148 140 154 128 154 Z" fill="${BASE}" ${OUT()}/>
    <path d="M112 123 C 128 123 138 132 137 144 C 136 150 131 153.6 124 154 C 120 146 116 134 112 123 Z" fill="${BASE}" ${OUT()}/>
    <path d="M56 150 C 72 153 108 153 126 151 C 118 148 98 146 80 146 C 70 146 62 147 56 150 Z" fill="${SH}"/>
    <path d="M92 124 Q100 127 106 125 M118 130 Q124 134 126 140" stroke="${SH2}" stroke-width="1.2" fill="none" stroke-linecap="round"/>
    <g transform="translate(-20 52) rotate(-10 80 72) translate(80 98) scale(.9) translate(-80 -98)">
      <g transform="rotate(-22 66 60)">${earShape()}</g>
      <g transform="rotate(52 94 60)"><g transform="matrix(-1 0 0 1 160 0)">${earShape()}</g></g>
      ${headBase}${sleepEye(69, 1)}${sleepEye(91, -1)}${nose}${smile}
    </g>
        <path d="M140 128 C 160 138 158 160 124 161 C 100 161.6 70 161 46 158 Q34 156 30 150 Q34 152 38 151 Q32 146 34 141 Q38 146 44 147 C 66 151 96 151 114 147 C 130 143 138 137 140 128 Z" fill="url(#fx-tail-curl)" ${OUT()}/>
    <path d="M52 154 Q60 156 70 156 M120 152 Q132 150 140 142" stroke="${SH2}" stroke-width="1.2" fill="none" stroke-linecap="round"/>
    <path d="M70 155 Q90 157 112 155" stroke="${SH2}" stroke-width="1.2" fill="none" stroke-linecap="round"/>
  </g></g>`;

  // Значки над головой.
  const props = `<g class="fx-props">
    <g class="fx-think">
      <circle cx="112" cy="40" r="2.6" fill="#eef3fa" ${OUT(1)}/>
      <circle cx="120" cy="30" r="4" fill="#eef3fa" ${OUT(1)}/>
      <ellipse cx="138" cy="14" rx="17" ry="10.5" fill="#eef3fa" ${OUT(1.2)}/>
      <circle class="fx-dot fx-dot1" cx="131" cy="14" r="2.3" fill="#5b6b82"/>
      <circle class="fx-dot fx-dot2" cx="138" cy="14" r="2.3" fill="#5b6b82"/>
      <circle class="fx-dot fx-dot3" cx="145" cy="14" r="2.3" fill="#5b6b82"/>
    </g>
    <g class="fx-bang"><circle cx="136" cy="12" r="11" fill="#f0b35a" ${OUT()}/><rect x="134.3" y="4.4" width="3.4" height="9" rx="1.7" fill="${OL}"/><circle cx="136" cy="17.6" r="1.9" fill="${OL}"/></g>
    <g class="fx-zzz" fill="#a9c6ea" font-family="Segoe UI, sans-serif" font-weight="700">
      <text class="fx-z fx-z1" x="74" y="108" font-size="11">z</text>
      <text class="fx-z fx-z2" x="84" y="98" font-size="14">z</text>
      <text class="fx-z fx-z3" x="96" y="86" font-size="18">z</text>
    </g>
    <g class="fx-sparkles" fill="#fff">
      <path class="fx-spark" style="transform-origin:28px 54px" d="M28 44 Q29.2 52.8 38 54 Q29.2 55.2 28 64 Q26.8 55.2 18 54 Q26.8 52.8 28 44 Z"/>
      <path class="fx-spark" style="transform-origin:140px 36px;animation-delay:.35s" d="M140 28 Q141 35 148 36 Q141 37 140 44 Q139 37 132 36 Q139 35 140 28 Z"/>
      <path class="fx-spark" style="transform-origin:28px 116px;animation-delay:.7s" d="M28 110 Q29 115 34 116 Q29 117 28 122 Q27 117 22 116 Q27 115 28 110 Z"/>
      <circle class="fx-spark" style="transform-origin:132px 70px;animation-delay:.2s" cx="132" cy="70" r="1.8"/>
    </g>
    <path class="fx-sweat" d="M112 54 Q117.6 62 115.4 65.6 Q112 68.4 109.2 65.6 Q107.4 62 112 54 Z" fill="#9fd4ff" ${OUT(1)}/>
  </g>`;

  const svg = `<svg class="iney-fox" viewBox="16 -10 150 166" xmlns="http://www.w3.org/2000/svg" data-pose="idle" aria-hidden="true">
  ${defs}
  <g class="fx-glow"><ellipse cx="80" cy="100" rx="70" ry="64" fill="url(#fx-glowgrad)"/></g>
  <g class="fx-sit">
    ${tail}
    <g class="fx-bodyall"><g class="fx-torso">${body}</g>${head}${pawWave}${pawChin}</g>
  </g>
  ${curl}
  ${props}
</svg>`;

  globalThis.IneySkin = { id: 'fox', name: 'Иней', svg };
})();
