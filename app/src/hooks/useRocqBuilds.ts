import { useEffect, useState } from "react";
import type { Package } from "../components/panels/PackagesPanel";
import type { Build, Rocq } from "../lib/detect";

export type RocqBuilds = Record<Rocq, Package[]>;

async function packagesOf(build: Build): Promise<Package[] | null> {
  const r = await fetch(`${import.meta.env.BASE_URL}rocq/${build}/packages.json`);
  return r.ok ? r.json() : null;
}

export const rocqVersion = (packages: Package[]) => packages.find((p) => p.name === "rocq-core")?.version;

// (null while loading, or when the site has no latest build)
export function useRocqBuilds(build: Build): RocqBuilds | null {
  const [builds, setBuilds] = useState<RocqBuilds | null>(null);
  useEffect(() => {
    Promise.all([packagesOf(build === "latest" ? "full" : build), packagesOf("latest")])
      .then(([stable, latest]) => {
        if (stable && latest && rocqVersion(stable) && rocqVersion(latest)) setBuilds({ stable, latest });
      })
      .catch(() => {});
  }, [build]);
  return builds;
}
