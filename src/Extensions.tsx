import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowRight, FileJson, Plug } from "lucide-react";

export type Manifest = {
  schemaVersion: number;
  id: string;
  name: string;
  endpoint: string;
  markets: string[];
  symbolFormat: string;
  query: Record<string, string>;
  authentication: { type: "none" | "bearer" | "header"; name?: string };
  response: Record<string, string | null>;
};
export type Extension = {
  source: string;
  manifest: Manifest;
  enabled: boolean;
  requires_key: boolean;
};
export const extensionKey = (source: string) =>
  source.startsWith("ext/") ? "extension_key" : "manage_key";

export function Extensions({
  rows,
  update,
  useProvider,
  run,
}: {
  rows: Extension[];
  update: (item: Extension) => void;
  useProvider: (item: Extension) => void;
  run: (work: () => Promise<void>) => Promise<void>;
}) {
  const [preview, setPreview] = useState<{ raw: string; manifest: Manifest }>();
  const [installed, setInstalled] = useState("");
  return (
    <div className="extension-manager">
      <div className="row">
        <Plug />
        <h2>Provider extensions</h2>
      </div>
      <small>
        Import a JSON manifest to add a daily market data feed. Requests go to
        the endpoint you review below.
      </small>
      <label className="extension-upload">
        Import provider manifest{" "}
        <input
          aria-label="Provider manifest file"
          type="file"
          accept=".json,application/json"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            setPreview(undefined);
            setInstalled("");
            if (file)
              void run(async () => {
                if (file.size > 32768)
                  throw Error("Provider manifests must be at most 32 KB.");
                const raw = await file.text();
                const manifest = await invoke<Manifest>("extension_preview", {
                  data: raw,
                });
                setPreview({ raw, manifest });
              });
          }}
        />
      </label>
      {preview && (
        <div className="extension-preview">
          <div className="row">
            <FileJson />
            <b>{preview.manifest.name}</b>
            <div className="grow" />
            <small>Schema {preview.manifest.schemaVersion}</small>
          </div>
          <small>{preview.manifest.endpoint}</small>
          <small>
            {preview.manifest.markets.join(" · ")} ·{" "}
            {preview.manifest.authentication.type === "none"
              ? "No key"
              : preview.manifest.authentication.type === "bearer"
                ? "Bearer key"
                : "Key header " + preview.manifest.authentication.name}
          </small>
          <details>
            <summary>Review full manifest</summary>
            <pre>{JSON.stringify(preview.manifest, null, 2)}</pre>
          </details>
          <div className="row">
            <button onClick={() => setPreview(undefined)}>Cancel</button>
            <div className="grow" />
            <button
              className="primary"
              onClick={() =>
                void run(async () => {
                  const row = await invoke<Extension>("extension_install", {
                    data: preview.raw,
                  });
                  update(row);
                  setInstalled(row.manifest.name);
                  setPreview(undefined);
                })
              }
            >
              Install extension
            </button>
          </div>
        </div>
      )}
      {installed && <small role="status">Installed {installed}.</small>}
      <div className="extension-list">
        {rows.map((item) => (
          <div key={item.source} className="saved row">
            <div className="extension-item">
              <b>{item.manifest.name}</b>
              <small>
                {item.manifest.id} · {item.enabled ? "Enabled" : "Disabled"}
              </small>
              <small>{item.manifest.endpoint}</small>
            </div>
            <div className="grow" />
            <button
              onClick={() =>
                void run(async () =>
                  update(
                    await invoke<Extension>("extension_enable", {
                      source: item.source,
                      enabled: !item.enabled,
                    }),
                  ),
                )
              }
            >
              {item.enabled ? "Disable" : "Enable"}
            </button>
            <button
              className="chosen"
              disabled={!item.enabled}
              onClick={() => useProvider(item)}
            >
              Use provider <ArrowRight />
            </button>
          </div>
        ))}
        {!rows.length && <small>No extensions installed.</small>}
      </div>
    </div>
  );
}
