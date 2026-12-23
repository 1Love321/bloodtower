import { Foundry, type PackOption } from "../components/Foundry.tsx";
import { ERROR_CODES, errorText, GfError } from "../lib/errors.ts";
import { wallOf } from "../lib/names.ts";
import { loadConfig } from "../lib/server/config.ts";
import { listPacks, openWorkspace, type PackSummary } from "../lib/server/packs.ts";
import { releaseSnapshot } from "../lib/server/review.ts";
import { markStandIns } from "../lib/server/stand-in.ts";

// Packs change on disk while the app runs: read them on every request.
export const dynamic = "force-dynamic";

type Search = Promise<Record<string, string | string[] | undefined>>;

const one = (value: string | string[] | undefined): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

const optionOf = (pack: PackSummary): PackOption => ({
  id: pack.id ?? null,
  kind: pack.kind ?? null,
  name: pack.name ?? null,
  dir: pack.dir,
  error: pack.error ?? null,
});

export default async function Page({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const config = loadConfig();
  let packs: PackSummary[] = [];
  try {
    packs = await listPacks(config);
    const ws = await openWorkspace(config, one(params.pack));
    const [snapshot, { rows, unreadable }] = await Promise.all([
      releaseSnapshot(ws),
      markStandIns(ws),
    ]);
    return (
      <Foundry
        key={JSON.stringify([one(params.row), one(params.review)])}
        snapshot={{ ...snapshot, unreadable }}
        reviewKey={one(params.review)}
        returnPack={one(params.back)}
        packs={packs.map(optionOf)}
        mode={ws.mode}
        packId={ws.active.id}
        packName={ws.active.pack.name}
        baseId={ws.base.id}
        rows={rows}
        wall={wallOf({
          rows,
          pack: ws.active.raw,
          base: ws.base.raw,
          story: ws.mode === "story",
        })}
        listed={one(params.view) === "list"}
        packsDir={config.packsDir}
        initialRow={one(params.row) ?? null}
        detailed={one(params.details) !== undefined}
        // The editors read each layer's effective bindings: pack.json `beats`, then legacy ones.
        authoring={{ ...ws.active.authoring, bindings: ws.active.bindings }}
        baseAuthoring={{ ...ws.base.authoring, bindings: ws.base.bindings }}
        autoCompile={config.autoCompile === true}
        rendererSet={config.renderer !== undefined}
      />
    );
  } catch (error) {
    const code = error instanceof GfError ? error.code : "GF_INTERNAL";
    console.error(`[${code}] open pack: ${errorText(error)}`);
    return (
      <main className="page-error">
        <h1>Artdesign</h1>
        <div className="alert" role="alert">
          <b>{ERROR_CODES[code]}</b> <span className="code">{code}</span>
          <p className="mono">{errorText(error)}</p>
          {one(params.visit) && <p>Check the pack and ask T3 for a fresh link.</p>}
        </div>
        {packs.length > 0 && (
          <ul className="pack-links">
            {packs.map((pack) =>
              pack.id ? (
                <li key={pack.dir}>
                  <a href={`/?pack=${encodeURIComponent(pack.id)}`}>
                    {pack.name ?? pack.id} ({pack.kind})
                  </a>
                </li>
              ) : (
                <li key={pack.dir} className="mono">
                  {pack.dir}: {pack.error}
                </li>
              ),
            )}
          </ul>
        )}
        <p>
          Packs are read from <code>{config.packsRoot}</code> (<code>ARTDESIGN_PACKS_ROOT</code>
          ).
        </p>
      </main>
    );
  }
}
