import { useEffect, useId, useRef, useState } from "react";
import { unlock } from "./api.ts";

/** What the reader was about to do. */
export type Wanted = "brief" | "question" | "usage";

const WORDS: Record<Wanted, { title: string; why: string }> = {
  brief: {
    title: "A new brief needs an access code",
    why: "Nobody has asked for this one yet, and each new brief costs money to write. The tables and charts on this page are free, and so is every saved brief in the company list.",
  },
  question: {
    title: "Questions need an access code",
    why: "The agent answers them live, and each answer costs money. The briefs, tables and charts are free to read.",
  },
  usage: {
    title: "Usage needs an access code",
    why: "It shows what the app spends, so it’s for the person who runs it.",
  },
};

/** Stands between the reader and anything that costs money. */
export function CodeDialog({ wanted, done, close }: { wanted: Wanted; done: () => void; close: () => void }) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [code, setCode] = useState("");
  const [state, setState] = useState<"ready" | "checking" | { problem: string }>("ready");
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const { title, why } = WORDS[wanted];

  return (
    <dialog ref={dialog} className="code" aria-labelledby={`${id}-title`} onClose={close}>
      <h2 id={`${id}-title`}>{title}</h2>
      <p>{why}</p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setState("checking");
          unlock(code.trim()).then(done, (error: Error) => setState({ problem: error.message }));
        }}
      >
        <label htmlFor={id}>Access code</label>
        <input
          id={id}
          type="password"
          autoComplete="current-password"
          required
          value={code}
          aria-describedby={`${id}-problem`}
          onChange={(event) => setCode(event.target.value)}
        />
        <p id={`${id}-problem`} role="alert" className="wrong">
          {typeof state === "object" && state.problem}
        </p>
        <div>
          <button type="submit" disabled={state === "checking"}>
            {state === "checking" ? "Checking" : "Continue"}
          </button>
          <button type="button" className="link" onClick={() => dialog.current?.close()}>
            Not now
          </button>
        </div>
      </form>
      <p className="ask-for-one">
        No code? <a href="https://derekxie.com">Ask Derek for one</a>.
      </p>
    </dialog>
  );
}
