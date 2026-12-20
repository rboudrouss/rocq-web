import { isMac, navLabel } from "../../lib/keys";
import { quickFixKey } from "../editor/problems";

const mod = isMac ? "⌘" : "Ctrl+";

// The keyboard shortcuts (the navigation's, RocqIDE's)
const shortcuts = [
  [`${navLabel("ArrowDown")}, ${navLabel("ArrowUp")}`, "Check the next sentence, back one"],
  [`${navLabel("ArrowRight")}, Ctrl+Enter`, "Check up to the cursor"],
  [`${navLabel("Home")}, ${navLabel("End")}`, "Back to the start, check up to the end"],
  ["F8, Shift+F8", "Next or previous error or warning"],
  [quickFixKey, "Quick fixes of the error or warning at the cursor"],
  ["F12, Ctrl+click", "Go to the definition"],
  [`${mod}F, ${mod}H`, "Find, find and replace"],
  ["Ctrl+Space", "Complete a name, or a symbol after a backslash (\\forall)"],
  ["Right click (files)", "New file or folder, import, project files, rename, download"],
];

export function HelpPopover({ close }: { close: () => void }) {
  return (
    <div className="help" onClick={close}>
      <table>
        <tbody>
          {shortcuts.map(([k, what]) => (
            <tr key={k}>
              <td>
                <kbd>{k}</kbd>
              </td>
              <td>{what}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
