import type { TextJob } from './text-model';
import { MLCEngine, prebuiltAppConfig } from '@mlc-ai/web-llm';

const modelId = 'Qwen3.5-0.8B-q4f16_1-MLC';
const revision = '0ec138972555613c1d7812a821778ad0398c8790';
let engine: MLCEngine | undefined;

async function generate(job: TextJob) {
  if (!engine) {
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter?.features.has('shader-f16') || adapter.info?.isFallbackAdapter) {
      throw new Error('The AI editor needs a compatible WebGPU adapter.');
    }
    const record = prebuiltAppConfig.model_list.find(item => item.model_id === modelId);
    if (!record) throw new Error('Model configuration is missing.');
    self.postMessage({ status: 'Getting the AI editor ready. First use may take longer.' });
    let reportedPercent = -10;
    engine = new MLCEngine({
      initProgressCallback: ({ progress }) => {
        const percent = Math.min(99, Math.floor(progress * 100));
        if (percent < reportedPercent + 10) return;
        reportedPercent = percent;
        self.postMessage({ status: `Getting the AI editor ready… ${percent}%` });
      },
      appConfig: {
        cacheBackend: 'cache',
        model_list: [{ ...record, model: `${record.model}/resolve/${revision}/` }],
      },
      logLevel: 'WARN',
    });
    await engine.reload(modelId, { context_window_size: 4096 });
  }

  self.postMessage({ status: 'Editing your prompt…', generating: true });
  const completion = await engine.chat.completions.create({
    messages: [{ role: 'system', content: job.instruction }, { role: 'user', content: job.input }],
    temperature: 0,
    max_tokens: job.maxTokens,
    response_format: { type: 'json_object', schema: JSON.stringify(job.schema) },
    extra_body: { enable_thinking: false },
  });
  const choice = completion.choices[0];
  const result = choice?.message.content?.replace(/^\s*<think>[\s\S]*?<\/think>\s*/, '').trim();
  if (!result || choice.finish_reason === 'length') throw new Error('The model did not finish the edit.');
  return result;
}

self.onmessage = async ({ data }: MessageEvent<TextJob>) => {
  try {
    self.postMessage({ result: await generate(data) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Local text model failed.' });
  }
};
