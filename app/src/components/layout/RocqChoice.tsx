import { type RocqBuilds, rocqVersion } from "../../hooks/useRocqBuilds";
import { type Build, canRunLatest, chooseRocq, type Rocq } from "../../lib/detect";

export function RocqChoice({ build, builds }: { build: Build; builds: RocqBuilds }) {
  const latestHere = canRunLatest();
  return (
    <select
      className="rocq-choice"
      aria-label="Rocq version"
      value={build === "latest" ? "latest" : "stable"}
      onChange={(e) => chooseRocq(e.target.value as Rocq)}
      title="The Rocq version: the older one comes with every package, the newer one with the packages that support it. Rocq starts again with the other."
    >
      <option value="stable">Rocq {rocqVersion(builds.stable)}</option>
      <option value="latest" disabled={!latestHere}>
        Rocq {rocqVersion(builds.latest)}
        {latestHere ? "" : " (needs JSPI)"}
      </option>
    </select>
  );
}
