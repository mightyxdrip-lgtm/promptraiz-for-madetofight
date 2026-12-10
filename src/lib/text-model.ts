export type TextJob = { instruction: string; input: string; schema: object; maxTokens: number };
type Reply = { status: string; generating?: boolean } | { result: string } | { error: string };

let worker: Worker | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;
let running = false;

function release() {
  clearTimeout(idle);
  worker?.terminate();
  worker = undefined;
}

export function releaseIdleTextModel() {
  if (!running) release();
}

export async function runTextModel(job: TextJob, signal: AbortSignal, onStatus: (status: string) => void): Promise<string> {
  signal.throwIfAborted();
  if (running) throw new Error('The text editor is already running.');
  clearTimeout(idle);
  const current = worker ??= new Worker(new URL('./text-model.worker.ts', import.meta.url), { type: 'module' });
  running = true;

  return new Promise<string>((resolve, reject) => {
    let timeout = setTimeout(() => fail(new Error('The AI editor took too long to get ready.')), 240_000);
    function finish() {
      clearTimeout(timeout);
      signal.removeEventListener('abort', cancel);
      current.onmessage = current.onerror = current.onmessageerror = null;
      running = false;
    }
    function fail(error: unknown) {
      finish();
      release();
      reject(error);
    }
    function cancel() { fail(signal.reason); }

    signal.addEventListener('abort', cancel, { once: true });
    current.onerror = () => fail(new Error('The AI editor could not start.'));
    current.onmessageerror = () => fail(new Error('The AI editor returned an unreadable result.'));
    current.onmessage = ({ data }: MessageEvent<Reply>) => {
      if ('status' in data) {
        onStatus(data.status);
        if (data.generating) {
          clearTimeout(timeout);
          timeout = setTimeout(() => fail(new Error('The AI editor took too long to respond.')), 40_000);
        }
      } else if ('error' in data) {
        fail(new Error(data.error));
      } else {
        finish();
        idle = setTimeout(release, 60_000);
        resolve(data.result);
      }
    };
    try {
      current.postMessage(job);
    } catch (error) {
      fail(error);
    }
  });
}
