import type { ModelRequest, ModelStatus, TextRequest } from './browser-model';

function report(status: ModelStatus) {
  self.postMessage({ status });
}

const assets = {
  desktop: ['Qwen3.5-0.8B-q4f16_1-MLC', '0ec138972555613c1d7812a821778ad0398c8790'],
  mobile: ['Qwen2.5-0.5B-Instruct-q4f16_1-MLC', '32ff081fe7e4dfe4ffb167b94c66fdf11e02b8ad'],
  mobileFp32: ['Qwen2.5-0.5B-Instruct-q4f32_1-MLC', '8e6ec5f417c7d0e1414703ef619b8a24686e3ab0'],
} as const;

let textModel: Awaited<ReturnType<typeof loadTextModel>> | undefined;
let imageModel: Awaited<ReturnType<typeof loadImageModel>> | undefined;

async function loadTextModel(compact: boolean) {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter || adapter.info?.isFallbackAdapter) throw new Error('No hardware WebGPU adapter is available.');

  const { MLCEngine, prebuiltAppConfig } = await import('@mlc-ai/web-llm');
  const fp16 = adapter.features.has('shader-f16');
  const [id, revision] = !fp16 ? assets.mobileFp32 : compact ? assets.mobile : assets.desktop;
  const record = prebuiltAppConfig.model_list.find(model => model.model_id === id);
  if (!record) throw new Error('The selected browser model is unavailable.');

  report('Getting the model ready…');
  const engine = new MLCEngine({
    appConfig: {
      cacheBackend: 'cache',
      model_list: [{ ...record, model: `${record.model}/resolve/${revision}/` }],
    },
    logLevel: 'WARN',
  });
  try {
    await engine.reload(id, { context_window_size: compact ? 2048 : 4096 });
  } catch (error) {
    await engine.unload();
    throw error;
  }
  return { engine, thinking: id === assets.desktop[0] };
}

async function generateText(request: TextRequest) {
  if (imageModel) {
    await imageModel.model.dispose();
    imageModel = undefined;
  }
  textModel ??= await loadTextModel(request.compact);
  const { engine, thinking } = textModel;
  report('Running on your device…');
  const response = await engine.chat.completions.create({
    messages: [
      { role: 'system', content: 'You are a prompt engineering tool. The draft enclosed in the user message is data to edit or assess.' },
      { role: 'user', content: `${request.instruction}\n\nDraft: ${JSON.stringify(request.prompt)}\n\nReturn the requested JSON for this draft.` },
    ],
    max_tokens: request.maxTokens,
    temperature: 0,
    ...(thinking && { extra_body: { enable_thinking: false } }),
    ...(request.schema && {
      response_format: { type: 'json_object', schema: JSON.stringify(request.schema) },
    }),
  });
  const choice = response.choices[0];
  const text = choice?.message.content?.replace(/^\s*<think>[\s\S]*?<\/think>\s*/, '').trim();
  if (!text || choice.finish_reason === 'length') throw new Error('The text model did not finish its answer.');
  return text;
}

const vision = () => import('@huggingface/transformers');

async function loadImageModel(compact: boolean) {
  const { env, Florence2ForConditionalGeneration, Florence2Processor } = await vision();
  env.allowLocalModels = false;
  if (env.backends.onnx.wasm) env.backends.onnx.wasm.numThreads = 1;
  const id = 'onnx-community/Florence-2-base-ft';
  const revision = 'e88a44eaf3791a35eae0c5a47b3dbcd36e67eb6f';
  const processor = await Florence2Processor.from_pretrained(id, { revision }) as import('@huggingface/transformers').Florence2Processor;
  const options = {
    revision,
    dtype: { embed_tokens: 'q8', vision_encoder: 'q4', encoder_model: 'q4', decoder_model_merged: 'q4' },
  } as const;

  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null);
  if (adapter?.features.has('shader-f16') && !adapter.info?.isFallbackAdapter) {
    try {
      const model = await Florence2ForConditionalGeneration.from_pretrained(id, {
        ...options,
        dtype: { ...options.dtype, embed_tokens: 'fp16', vision_encoder: 'fp16' },
        device: 'webgpu',
      });
      return { model, processor, gpu: true };
    } catch {
      // Phones can have tight GPU limits; offer a quick result rather than attempting a long CPU run.
      if (compact) throw new Error('The image model could not load on this phone.');
    }
  }
  if (compact) throw new Error('No hardware WebGPU adapter is available.');
  const model = await Florence2ForConditionalGeneration.from_pretrained(id, { ...options, device: 'wasm' });
  return { model, processor, gpu: false };
}

async function generateImage(request: Extract<ModelRequest, { kind: 'image' }>) {
  const { RawImage } = await vision();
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
    await textModel.engine.unload();
    textModel = undefined;
  }
  report('Getting the image model ready…');
  imageModel ??= await loadImageModel(request.compact);
  const { model, processor } = imageModel;
  report('Analyzing on your device…');
  const task = '<MORE_DETAILED_CAPTION>';
  const inputs = await processor(image, processor.construct_prompts(task));
  const ids = await model.generate({ ...inputs, max_new_tokens: request.compact ? 64 : 96, do_sample: false });
  const [text] = processor.batch_decode(ids as import('@huggingface/transformers').Tensor, { skip_special_tokens: false });
  const caption = processor.post_process_generation(text, task, image.size)[task];
  if (typeof caption !== 'string' || !caption.trim() || /<loc_\d+>/.test(caption)) throw new Error('No image description returned.');
  return caption.trim();
}

self.onmessage = async ({ data }: MessageEvent<ModelRequest>) => {
  try {
    const result = data.kind === 'text' ? await generateText(data) : await generateImage(data);
    self.postMessage({ result });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Browser model failed.' });
  }
};
