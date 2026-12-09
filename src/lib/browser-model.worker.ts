import { env, Florence2ForConditionalGeneration, Florence2Processor, pipeline, RawImage } from '@huggingface/transformers';
import type { ProgressInfo, Tensor } from '@huggingface/transformers';
import type { ModelRequest, ModelStatus } from './browser-model';

env.allowLocalModels = false;

// The worker keeps inference off the UI thread. WASM also works without WebGPU.
if (env.backends.onnx.wasm) env.backends.onnx.wasm.numThreads = 1;

function report(status: ModelStatus) {
  self.postMessage({ status });
}

function reportDownload(event: ProgressInfo) {
  if (event.status === 'progress' && event.total >= 1_000_000) {
    report(`Downloading model… ${Math.floor(event.loaded / 1_000_000)} MB`);
  }
}

let textModel: Awaited<ReturnType<typeof loadTextModel>> | undefined;
let imageModel: Awaited<ReturnType<typeof loadImageModel>> | undefined;

function loadTextModel() {
  return pipeline('text-generation', 'onnx-community/SmolLM2-360M-Instruct-ONNX', {
    revision: 'fe7c7db4c8921c9e3fa1c65cfd296fb3b1b1a8f9',
    device: 'wasm',
    dtype: 'q8',
    progress_callback: reportDownload,
  });
}

async function loadImageModel() {
  const id = 'onnx-community/Florence-2-base-ft';
  const revision = 'e88a44eaf3791a35eae0c5a47b3dbcd36e67eb6f';
  const processor = await Florence2Processor.from_pretrained(id, { revision }) as Florence2Processor;
  const model = await Florence2ForConditionalGeneration.from_pretrained(id, {
    revision,
    device: 'wasm',
    dtype: { embed_tokens: 'q8', vision_encoder: 'q4', encoder_model: 'q4', decoder_model_merged: 'q4' },
    progress_callback: reportDownload,
  });
  return { model, processor };
}

async function generate(request: ModelRequest): Promise<string> {
  report('Preparing device model…');
  if (request.kind === 'text') {
    // Keep only one model resident at a time. Weights remain in the browser cache.
    if (imageModel) {
      await imageModel.model.dispose();
      imageModel = undefined;
    }
    textModel ??= await loadTextModel();
    const { prompt, instruction, maxTokens } = request;
    const input = [
      { role: 'system', content: 'You edit and evaluate prompts for Promptraitz.' },
      { role: 'user', content: `Input draft: ${JSON.stringify(prompt)}\n\n${instruction}` },
    ];
    const formatted = textModel.tokenizer.apply_chat_template(input, { tokenize: false, add_generation_prompt: true });
    if (typeof formatted !== 'string') throw new Error('Could not format the prompt.');
    if (textModel.tokenizer.encode(formatted).length > 3072) throw new Error('Input is too long for the browser model.');
    report('Running on your device…');
    const [result] = await textModel(formatted, { max_new_tokens: maxTokens, do_sample: false, return_full_text: false });
    if (Array.isArray(result) || typeof result.generated_text !== 'string') throw new Error('Unexpected text result.');
    return result.generated_text.trim();
  }

  const bitmap = await createImageBitmap(request.image);
  const scale = Math.min(1, 768 / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
  try {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image canvas unavailable.');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }
  const image = RawImage.fromCanvas(canvas);

  if (textModel) {
    await textModel.dispose();
    textModel = undefined;
  }
  imageModel ??= await loadImageModel();
  const { model, processor } = imageModel;
  report('Analyzing on your device…');
  const task = '<MORE_DETAILED_CAPTION>';
  const inputs = await processor(image, processor.construct_prompts(task));
  const ids = await model.generate({ ...inputs, max_new_tokens: 100, do_sample: false });
  const [text] = processor.batch_decode(ids as Tensor, { skip_special_tokens: false });
  const caption = processor.post_process_generation(text, task, image.size)[task];
  if (typeof caption !== 'string' || !caption.trim()) throw new Error('No image description returned.');
  return caption.trim();
}

self.onmessage = async ({ data }: MessageEvent<ModelRequest>) => {
  try {
    self.postMessage({ result: await generate(data) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Browser model failed.' });
  }
};
