export type SpellingEdit = { original: string; replacement: string };
export type ProofreadResult = { text: string; edits: SpellingEdit[]; suggestions: SpellingEdit[] };

let worker: Worker | undefined;
let requestId = 0;

export function proofreadDraft(draft: string): Promise<ProofreadResult> {
  const unchanged = { text: draft, edits: [], suggestions: [] };
  if (!draft || typeof Worker === 'undefined') return Promise.resolve(unchanged);

  // The dictionary is fetched on demand and parsed outside the page's UI thread.
  return new Promise(resolve => {
    let current: Worker;
    try {
      current = worker ??= new Worker(new URL('./proofread.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      resolve(unchanged);
      return;
    }

    const id = ++requestId;
    const timeout = setTimeout(fail, 4000);
    function finish(result: ProofreadResult) {
      clearTimeout(timeout);
      current.removeEventListener('message', receive);
      current.removeEventListener('error', fail);
      current.removeEventListener('messageerror', fail);
      resolve(result);
    }
    function fail() {
      current.terminate();
      if (worker === current) worker = undefined;
      finish(unchanged);
    }
    function receive({ data }: MessageEvent<{ id: number; result: ProofreadResult }>) {
      if (data.id === id) finish(data.result);
    }
    current.addEventListener('message', receive);
    current.addEventListener('error', fail);
    current.addEventListener('messageerror', fail);
    try {
      current.postMessage({ id, draft });
    } catch {
      fail();
    }
  });
}
