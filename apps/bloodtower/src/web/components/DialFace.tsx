import { DIAL, stopAngle, stopPoint } from "../lib/dial.ts";

/**
 * The party dial's brass face (#1180). The TV and the iPads draw the same one, so a player who looks
 * from one to the other sees one instrument. The numerals are drawn only on the TV: on the iPad they
 * are buttons laid over the face.
 */
export function DialFace({
  labels,
  index,
  numerals = false,
}: {
  labels: readonly string[];
  index: number;
  numerals?: boolean;
}) {
  const count = labels.length;
  const { cx, cy, rim, needle } = DIAL;
  return (
    <svg className="bt-dial-face" viewBox={`0 0 ${DIAL.width} ${DIAL.height}`} aria-hidden="true">
      <defs>
        {/* Two faces on one page may share the ids: they are the same metal. */}
        <radialGradient id="bt-brass" gradientUnits="userSpaceOnUse" cx={cx} cy={cy} r={rim}>
          <stop offset="56%" stopColor="#7d5a2c" />
          <stop offset="64%" stopColor="#d9b46c" />
          <stop offset="86%" stopColor="#bf9554" />
          <stop offset="93%" stopColor="#8a6330" />
          <stop offset="100%" stopColor="#5c3f1c" />
        </radialGradient>
        <radialGradient id="bt-well" gradientUnits="userSpaceOnUse" cx={cx} cy={cy} r={needle}>
          <stop offset="0%" stopColor="#5e1212" />
          <stop offset="100%" stopColor="#170c08" />
        </radialGradient>
      </defs>
      <path
        className="bt-dial-plate"
        d={`M${cx - rim} ${cy + 10} V${cy} A${rim} ${rim} 0 0 1 ${cx + rim} ${cy} V${cy + 10} Z`}
      />
      <path
        className="bt-dial-inner"
        d={`M${cx - needle} ${cy} A${needle} ${needle} 0 0 1 ${cx + needle} ${cy}`}
      />
      <path
        className="bt-dial-engraving"
        d={`M${cx - rim + 9} ${cy} A${rim - 9} ${rim - 9} 0 0 1 ${cx + rim - 9} ${cy}`}
      />
      {labels.map((label, at) => {
        const from = stopPoint(at, count, rim - 1);
        const to = stopPoint(at, count, rim - 7);
        const text = stopPoint(at, count, DIAL.stops);
        return (
          <g key={label} data-chosen={at === index ? "true" : undefined}>
            <line className="bt-dial-tick" x1={from.x} y1={from.y} x2={to.x} y2={to.y} />
            {numerals ? (
              <text className="bt-dial-numeral" x={text.x} y={text.y}>
                {label}
              </text>
            ) : null}
          </g>
        );
      })}
      <g
        className="bt-dial-needle"
        style={{
          transform: `rotate(${stopAngle(index, count)}deg)`,
          transformOrigin: `${cx}px ${cy}px`,
        }}
      >
        <path
          d={`M${cx} ${cy - needle - 6} l5 12 l-3 -2 L${cx + 3} ${cy} h-6 L${cx - 2} ${cy - needle + 4} l-3 2 Z`}
        />
      </g>
      <circle className="bt-dial-boss" cx={cx} cy={cy} r="9" />
    </svg>
  );
}
