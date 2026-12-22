import type { SharedHelp as SharedHelpView } from "bloodtower-protocols";
import { helpText } from "../device/gearMenu.ts";

/**
 * Help an iPad asked for, on the TV as well (#1180), so one player's question is answered for the
 * table. It covers no choice, pauses nothing and has no control: the iPad closes it.
 */
export function SharedHelp({ help }: { help: SharedHelpView | undefined }) {
  if (!help) return null;
  return (
    <aside
      className="bt-shared-help"
      data-shared-help={help.screen}
      role="status"
      aria-label="Help"
    >
      <span className="bt-shared-help-mark" aria-hidden="true">
        ?
      </span>
      <p>{helpText(help.screen)}</p>
    </aside>
  );
}
