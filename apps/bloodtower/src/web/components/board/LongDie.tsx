import type { CSSProperties } from "react";

/** The die's cross-section stands this tall and its long sides this wide, in its own units. */
const SIDE = 100;

/**
 * A long die: a bar of bone with one flat side per value, which can only come to rest on one of
 * them. Drawn in CSS 3D. While it waits it turns slowly in the air and shows every side; as it rolls
 * it falls and tumbles until the drawn side faces the table; at rest it holds that side.
 */
export function LongDie({
  sides,
  amount,
  state,
}: {
  sides: readonly number[];
  amount: number | "unavailable" | null;
  state: "waiting" | "rolling" | "result";
}) {
  const at = typeof amount === "number" ? sides.indexOf(amount) : -1;
  // An amount no side carries cannot be shown by the die: it stays off the tray and the text speaks.
  if (amount !== null && at < 0) return null;
  const step = 360 / sides.length;
  const depth = SIDE / 2 / Math.tan(Math.PI / Math.max(3, sides.length));
  const style = {
    "--bt-die-step": `${step}deg`,
    "--bt-die-depth": `${depth.toFixed(2)}`,
    "--bt-die-rest": `${Math.max(0, at) * step}deg`,
  } as CSSProperties;
  return (
    <div className="bt-die-throw" data-die={state} style={style} aria-hidden="true">
      <div className="bt-die-shadow" />
      <div className="bt-die-lift">
        <div className="bt-die">
          {sides.map((side, index) => (
            <span
              key={side}
              style={{ "--bt-die-at": index } as CSSProperties}
              className="bt-die-side"
            >
              <i>{side}</i>
            </span>
          ))}
          <span className="bt-die-end" data-end="left" />
          <span className="bt-die-end" data-end="right" />
        </div>
      </div>
    </div>
  );
}
