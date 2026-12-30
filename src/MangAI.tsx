import { AIReply } from "./AIReply";
import { destination, pineDraft } from "./pineAI";
import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Sparkles, Send, Settings2, X } from "lucide-react";
import "./mang-ai.css";
import type { Strategy } from "./strategy";

type ProfileFields = { name: string; endpoint: string; model: string };
type Profile = ProfileFields & { id: number; has_key: boolean };
type Answer = { text: string; total_tokens: number | null; truncated: boolean };
type Exchange = {
  question: string;
  answer: Answer;
  model: string;
  contextLabel: string;
  endpoint: string;
};

const local = {
  name: "Local Ollama",
  endpoint: "http://localhost:11434/v1",
  model: "",
};
const cloud = {
  name: "OpenAI",
  endpoint: "https://api.openai.com/v1",
  model: "",
};
const custom = { name: "", endpoint: "", model: "" };

export function MangAI({
  context,
  label,
  lab,
  draft,
  setDraft,
  onDraft,
  onPine,
  close,
}: {
  context: string;
  label: string;
  lab: boolean;
  draft: boolean;
  setDraft: (draft: boolean) => void;
  onPine: (script: string) => void;
  onDraft: (strategy: Strategy) => void;
  close: () => void;
}) {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [selected, setSelected] = useState<number>();
  const [setting, settings] = useState(false);
  const [question, ask] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const [autoDraft, setAuto] = useState(false);
  const [progress, status] = useState("");
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const drafting = lab && draft;
  const preset = drafting
    ? "Enter when RSI 14 crosses below 30 and exit when it crosses above 65."
    : lab
      ? "What drove the results of this replay?"
      : "What stands out in the visible price range?";
  const active = profiles.find((p) => p.id === selected);
  const desktop = isTauri();
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!desktop) return;
    invoke<Profile[]>("ai_profiles")
      .then((rows) => {
        setProfiles(rows);
        setSelected(
          (
            rows.find(
              (p) => String(p.id) === localStorage.getItem("mang-ai-profile"),
            ) ?? rows[0]
          )?.id,
        );
        settings(rows.length === 0);
      })
      .catch((e) => setError(String(e)));
  }, [desktop]);
  useEffect(() => {
    const thread = bottom.current?.parentElement;
    if (thread)
      thread.scrollTop = pending
        ? thread.scrollHeight
        : ((
            Array.from(thread.querySelectorAll(".ai-exchange")).at(
              -1,
            ) as HTMLElement | null
          )?.offsetTop ?? thread.scrollHeight);
  }, [exchanges, pending]);
  function select(id: number | undefined) {
    setSelected(id);
    if (id !== undefined) localStorage.setItem("mang-ai-profile", String(id));
  }
  async function convert(answer: Answer, kind: "strategy" | "pine") {
    if (!active) return;
    setPending(true);
    setError("");
    status(kind === "strategy" ? "Drafting strategy" : "Writing Pine");
    try {
      if (answer.truncated)
        throw Error(
          "The response is incomplete. Ask for a shorter recommendation.",
        );
      if (kind === "strategy") {
        const draft = await invoke<Strategy>("ai_draft", {
          ...destination(active),
          description:
            "Convert the recommendation into a testable strategy. Preserve the entry and exit rules.",
          recommendation: answer.text,
        });
        if (mounted.current) onDraft(draft);
      } else {
        const script = await pineDraft(
          active,
          "Create an overlay for the price indicators in this recommendation.",
          answer.text,
        );
        if (mounted.current) onPine(script);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      status("");
      setPending(false);
    }
  }
  async function send(e: React.FormEvent) {
    e.preventDefault();
    const text = question.trim();
    if (!active || !text || pending) return;
    setPending(true);
    setError("");
    try {
      if (drafting) {
        const strategy = await invoke<Strategy>("ai_draft", {
          id: active.id,
          destination: active.endpoint,
          model: active.model,
          description: text,
        });
        if (mounted.current) onDraft(strategy);
        ask("");
        return;
      }
      const answer = await invoke<Answer>("ai_ask", {
        id: active.id,
        destination: active.endpoint,
        model: active.model,
        question: autoDraft
          ? text +
            "\nInclude a testable long-only strategy recommendation with explicit entry and exit rules, periods and thresholds for supported indicators."
          : text,
        context,
      });
      setExchanges((rows) => [
        ...rows,
        {
          question: text,
          answer,
          model: active.model,
          contextLabel: label,
          endpoint: active.endpoint,
        },
      ]);
      ask("");
      if (autoDraft && mounted.current) await convert(answer, "strategy");
    } catch (e) {
      setError(String(e));
    } finally {
      setPending(false);
    }
  }
  return (
    <aside className="mang-ai" aria-label="Mang AI">
      <div className="ai-heading">
        <Sparkles />
        <h2>Mang AI</h2>
        <div className="grow" />
        {desktop && (
          <button
            title="Inference profiles"
            disabled={pending}
            onClick={() => {
              setError("");
              settings(!setting);
            }}
          >
            <Settings2 />
          </button>
        )}
        <button title="Close Mang AI" onClick={close}>
          <X />
        </button>
      </div>
      {!desktop ? (
        <p>Use the desktop app to connect an inference endpoint.</p>
      ) : setting ? (
        <Editor
          active={active}
          profiles={profiles}
          select={select}
          done={(p) => {
            setProfiles((rows) => [...rows.filter((r) => r.id !== p.id), p]);
            select(p.id);
            settings(false);
          }}
          deleted={(id) => {
            const remaining = profiles.filter((p) => p.id !== id);
            setProfiles(remaining);
            select(remaining[0]?.id);
          }}
          back={() => settings(false)}
        />
      ) : (
        <>
          {active ? (
            <form className="ai-chat" onSubmit={send}>
              <label className="ai-profile">
                Inference profile
                <select
                  value={selected}
                  disabled={pending}
                  onChange={(e) => select(Number(e.target.value))}
                >
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.model}
                    </option>
                  ))}
                </select>
              </label>
              {lab && (
                <div className="ai-lab-modes">
                  <button
                    type="button"
                    disabled={pending}
                    className={!drafting ? "chosen" : ""}
                    onClick={() => {
                      setDraft(false);
                      setError("");
                    }}
                  >
                    Ask
                  </button>
                  <button
                    type="button"
                    disabled={pending}
                    className={drafting ? "chosen" : ""}
                    onClick={() => {
                      setDraft(true);
                      setError("");
                    }}
                  >
                    Draft strategy
                  </button>
                </div>
              )}
              <div className="ai-thread" aria-live="polite">
                {(drafting || !exchanges.length) && (
                  <button
                    type="button"
                    className="ai-suggestion"
                    disabled={pending}
                    onClick={() => ask(preset)}
                  >
                    {preset}
                  </button>
                )}
                {!drafting &&
                  exchanges.map((message, i) => (
                    <div key={i} className="ai-exchange">
                      <div className="ai-question">{message.question}</div>
                      <small>
                        {message.contextLabel} · {message.model}
                      </small>
                      <AIReply text={message.answer.text} />
                      {message.answer.truncated && (
                        <small>
                          Response reached the model’s output limit.
                        </small>
                      )}
                      {message.answer.total_tokens !== null && (
                        <small>
                          {message.answer.total_tokens.toLocaleString()} tokens
                        </small>
                      )}
                      {!message.answer.truncated &&
                        message.endpoint === active.endpoint &&
                        message.model === active.model && (
                          <div className="ai-convert">
                            <button
                              type="button"
                              disabled={pending}
                              title="Send this reply to the selected model for editable rules"
                              onClick={() =>
                                convert(message.answer, "strategy")
                              }
                            >
                              Draft from reply
                            </button>
                            <button
                              type="button"
                              disabled={pending}
                              title="Send this reply to the selected model for an overlay"
                              onClick={() => convert(message.answer, "pine")}
                            >
                              Write Pine
                            </button>
                          </div>
                        )}
                    </div>
                  ))}
                {pending && (
                  <small role="status">
                    {progress || "Waiting for"} {active.name}…
                  </small>
                )}
                <div ref={bottom} />
              </div>
              <div className="ai-compose">
                {error && (
                  <p className="down" role="alert">
                    {error}
                  </p>
                )}
                {!drafting && (
                  <details>
                    <summary>{label}</summary>
                    <pre>{context}</pre>
                  </details>
                )}
                {!drafting && (
                  <label className="ai-auto">
                    <input
                      type="checkbox"
                      checked={autoDraft}
                      disabled={pending}
                      onChange={(e) => setAuto(e.target.checked)}
                    />
                    Auto-draft strategy · 2 requests
                  </label>
                )}
                <small className="ai-endpoint" title={active.endpoint}>
                  {drafting
                    ? "Send strategy description to"
                    : autoDraft
                      ? "Send question, context and follow-up draft request to"
                      : "Send question and context to"}{" "}
                  {active.endpoint}
                </small>
                <textarea
                  aria-label={drafting ? "Describe strategy" : "Ask Mang AI"}
                  value={question}
                  disabled={pending}
                  maxLength={2000}
                  onChange={(e) => ask(e.target.value)}
                  placeholder={
                    drafting
                      ? "Describe entry and exit rules…"
                      : "Ask about this selection…"
                  }
                  rows={3}
                />
                <div className="ai-actions">
                  <small>
                    {drafting
                      ? "Review and edit in the builder"
                      : "Each question uses the current selection"}
                  </small>
                  <button
                    type="submit"
                    className="primary"
                    disabled={pending || !question.trim()}
                  >
                    <Send />
                    {drafting ? "Generate draft" : "Send"}
                  </button>
                </div>
              </div>
            </form>
          ) : (
            <div className="ai-empty">
              <p>
                {error ||
                  "Connect an inference endpoint to ask about your research."}
              </p>
              <button className="chosen" onClick={() => settings(true)}>
                Add inference profile
              </button>
            </div>
          )}
        </>
      )}
    </aside>
  );
}

function Editor({
  active,
  profiles,
  select,
  done,
  deleted,
  back,
}: {
  active?: Profile;
  profiles: Profile[];
  select: (id?: number) => void;
  done: (p: Profile) => void;
  deleted: (id: number) => void;
  back: () => void;
}) {
  const [draft, setDraft] = useState<ProfileFields>(active ?? local);
  const [key, setKey] = useState("");
  const [clear, setClear] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  function load(fields: ProfileFields) {
    setDraft(fields);
    setKey("");
    setClear(false);
    setConfirm(false);
    setError("");
  }
  async function action(fn: () => Promise<void>) {
    setPending(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(String(e));
    } finally {
      setPending(false);
    }
  }
  const endpointChanged =
    !!active && draft.endpoint.trim().replace(/\/+$/, "") !== active.endpoint;
  return (
    <form
      className="ai-editor"
      onSubmit={(e) => {
        e.preventDefault();
        void action(async () => {
          const profile = {
            name: draft.name,
            endpoint: draft.endpoint,
            model: draft.model,
          };
          done(
            await invoke<Profile>("ai_save", {
              id: active?.id ?? null,
              profile,
              key: key || null,
              clearKey: clear,
            }),
          );
        });
      }}
    >
      <fieldset disabled={pending}>
        <label>
          Inference profile
          <select
            aria-label="Manage inference profile"
            value={active?.id ?? ""}
            onChange={(e) => {
              const p = profiles.find((p) => String(p.id) === e.target.value);
              select(p?.id);
              load(p ?? local);
            }}
          >
            <option value="">New profile</option>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        {!active && (
          <div className="ai-presets">
            {[
              ["Ollama", local],
              ["OpenAI", cloud],
              ["Custom", custom],
            ].map(([title, p]) => (
              <button
                type="button"
                className="chosen"
                key={String(title)}
                onClick={() => load(p as ProfileFields)}
              >
                {String(title)}
              </button>
            ))}
          </div>
        )}
        <label>
          Name
          <input
            required
            maxLength={80}
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          />
        </label>
        <label>
          API base URL
          <input
            required
            type="url"
            maxLength={240}
            value={draft.endpoint}
            onChange={(e) => setDraft({ ...draft, endpoint: e.target.value })}
          />
        </label>
        <label>
          Model ID
          <input
            required
            maxLength={160}
            value={draft.model}
            onChange={(e) => setDraft({ ...draft, model: e.target.value })}
            placeholder="e.g. llama3.2"
          />
        </label>
        <label>
          API key
          <input
            type="password"
            autoComplete="off"
            maxLength={2048}
            value={key}
            onChange={(e) => {
              setKey(e.target.value);
              setClear(false);
            }}
            placeholder={
              active?.has_key && !endpointChanged
                ? "Saved in OS credential store"
                : "Optional for local Ollama"
            }
          />
        </label>
        {endpointChanged && active?.has_key && (
          <small>
            Changing the endpoint clears the old key. Enter a key for the new
            endpoint if required.
          </small>
        )}
        {active?.has_key && !endpointChanged && (
          <label className="ai-check">
            <input
              type="checkbox"
              checked={clear}
              onChange={(e) => {
                setClear(e.target.checked);
                setKey("");
              }}
            />
            Remove saved key
          </label>
        )}
        <div className="ai-actions">
          <button type="button" onClick={back}>
            Back
          </button>
          <button className="primary" type="submit">
            Save profile
          </button>
        </div>
        {active && (
          <button
            type="button"
            className="down"
            onClick={() =>
              confirm
                ? void action(async () => {
                    await invoke("ai_delete", { id: active.id });
                    deleted(active.id);
                    back();
                  })
                : setConfirm(true)
            }
          >
            {confirm ? "Confirm profile removal" : "Remove profile"}
          </button>
        )}
      </fieldset>
      {error && (
        <p className="down" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
