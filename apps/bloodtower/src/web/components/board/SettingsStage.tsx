import type { BoardView, SettingView } from "bloodtower-protocols";
import {
  chosenIndex,
  chosenLabel,
  settingAsk,
  settingKind,
  settingNote,
  settingUnit,
} from "../../lib/settingCopy.ts";
import { DialFace } from "../DialFace.tsx";

/** The values of the row in hand, all of them, with the chosen one marked. */
function Values({ setting }: { setting: SettingView }) {
  const kind = settingKind(setting);
  if (kind === "dial") {
    return (
      <DialFace
        labels={setting.options.map((option) => option.label)}
        index={chosenIndex(setting)}
        numerals
      />
    );
  }
  return (
    <ul className="bt-stage-values" data-kind={kind}>
      {setting.options.map((option) => (
        <li
          key={option.id}
          data-stage-option={option.id}
          data-chosen={option.id === setting.optionId ? "true" : "false"}
        >
          {option.label}
        </li>
      ))}
    </ul>
  );
}

/**
 * Game settings on the TV (#1180). The row an iPad has in hand takes the stage with every value it
 * can have, so the table can talk about it; the rest stand below with what they are set to. Display
 * only: the iPads turn the dial.
 */
export function SettingsStage({ view }: { view: BoardView }) {
  const settings = view.settings ?? [];
  const focused = settings.find((row) => row.id === view.settingFocus) ?? settings[0];
  if (!focused) {
    return (
      <div data-startup-panel="game-settings">
        <h1 className="bt-startup-title">{view.storyTitle ?? "Tonight’s story"}</h1>
        <p className="bt-startup-cue">This story has nothing to set. Go on from an iPad.</p>
      </div>
    );
  }
  const label = chosenLabel(focused);
  const kind = settingKind(focused);
  const unit = settingUnit(focused, label);
  const note = settingNote(focused);
  return (
    <div data-startup-panel="game-settings">
      <p className="bt-kicker" data-settings-story="">
        {view.storyTitle ?? "Tonight’s story"}
      </p>
      {/* The key replays the ink-in when another row takes the stage, not when its value changes. */}
      <section
        key={focused.id}
        className="bt-setting-stage"
        data-setting={focused.id}
        data-setting-focus=""
        data-kind={kind}
      >
        <h1 className="bt-startup-title">{settingAsk(focused)}</h1>
        <Values setting={focused} />
        <p className={kind === "dial" ? "bt-stage-chosen" : "bt-visually-hidden"} role="status">
          <b data-setting-value="">{label}</b>
          {unit ? ` ${unit}` : null}
        </p>
        {note ? <p className="bt-stage-note">{note}</p> : null}
      </section>
      {settings.length > 1 ? (
        <dl className="bt-settings bt-settings--rest">
          {settings
            .filter((row) => row !== focused)
            .map((row) => (
              <div key={row.id} className="bt-setting" data-setting={row.id}>
                <dt>{row.label}</dt>
                <dd data-setting-value="">{chosenLabel(row)}</dd>
              </div>
            ))}
        </dl>
      ) : null}
    </div>
  );
}
