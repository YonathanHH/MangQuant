import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Sparkles } from "lucide-react";
import { pineDraft, type Inference } from "./pineAI";

export function PineAssistant({
  code,
  accept,
}: {
  code: string;
  accept: (script: string) => void;
}) {
  const [profiles, setProfiles] = useState<Inference[]>([]);
  const [id, setId] = useState<number>();
  const [task, setTask] = useState("");
  const [include, setInclude] = useState(true);
  const [waiting, busy] = useState(false);
  const [error, fail] = useState("");
  const [suggestion, preview] = useState("");
  const current = profiles.find((p) => p.id === id);
  useEffect(() => {
    if (!isTauri()) return;
    invoke<Inference[]>("ai_profiles")
      .then((rows) => {
        setProfiles(rows);
        setId(
          (
            rows.find(
              (p) => String(p.id) === localStorage.getItem("mang-ai-profile"),
            ) ?? rows[0]
          )?.id,
        );
      })
      .catch((e) => fail(String(e)));
  }, []);
  return (
    <details className="pine-assist">
      <summary>
        <Sparkles />
        Write with Mang AI
      </summary>
      {current ? (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!task.trim() || waiting) return;
            busy(true);
            fail("");
            preview("");
            try {
              preview(
                await pineDraft(current, task.trim(), include ? code : ""),
              );
            } catch (e) {
              fail(String(e));
            } finally {
              busy(false);
            }
          }}
        >
          <select
            aria-label="Pine inference profile"
            value={id}
            disabled={waiting}
            onChange={(e) => setId(Number(e.target.value))}
          >
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.model}
              </option>
            ))}
          </select>
          <input
            type="text"
            aria-label="Pine request"
            maxLength={1800}
            value={task}
            disabled={waiting}
            placeholder="Add 20-day highs and lows in orange and blue"
            onChange={(e) => setTask(e.target.value)}
          />
          <label>
            <input
              type="checkbox"
              checked={include}
              disabled={waiting}
              onChange={(e) => setInclude(e.target.checked)}
            />{" "}
            Include current script
          </label>
          <div className="row">
            <small>Send to {current.endpoint}</small>
            <div className="grow" />
            <button className="chosen" disabled={waiting || !task.trim()}>
              {waiting ? "Writing…" : "Generate Pine"}
            </button>
          </div>
        </form>
      ) : (
        <p>Set up an inference profile in Mang AI to generate scripts.</p>
      )}
      {error && (
        <p role="alert" className="down">
          {error}
        </p>
      )}
      {suggestion && (
        <>
          <pre>{suggestion}</pre>
          <div className="row">
            <button onClick={() => preview("")}>Discard</button>
            <button
              className="chosen"
              onClick={() => {
                accept(suggestion);
                preview("");
              }}
            >
              Use in editor
            </button>
          </div>
        </>
      )}
    </details>
  );
}
