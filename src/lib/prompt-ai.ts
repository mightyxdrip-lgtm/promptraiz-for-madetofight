import { runBrowserModel, type ModelStatus } from './browser-model';
import { inspectImage, scanPromptSecurity } from './heuristics';
import { auditDraft, rewriteDraft } from './prompt-editor';
import { recordUsage } from './usage';
import { editWithModel, type LocalEditor } from './local-text-editor';
import { releaseIdleTextModel } from './text-model';
import { proofreadDraft, type ProofreadResult, type SpellingEdit } from './proofread';

export interface AnalysisResult {
  overallScore: number;
  category: string;
  criteria: {
    clarity: number;
    context: number;
    constraints: number;
    persona: number;
    tone: number;
  };
  feedback: string[];
  missingElements: string[];
  spellingEdits: SpellingEdit[];
  spellingSuggestions: SpellingEdit[];
  security?: ReturnType<typeof scanPromptSecurity>;
}

export interface OptimizationResult {
  optimizedPrompt: string;
  logicBreakdown: string[];
  method?: 'ai' | 'quick';
}

export interface EnhancementResult {
  enhancedPrompt: string;
  category: string;
  improvements: string[];
}

export interface ImageToPromptResult {
  generatedPrompt: string;
  negativePrompt?: string;
  visualAnalysis: string[];
  style?: string;
  camera?: string;
  lighting?: string;
  colorPalette?: string[];
  confidence?: string;
  mode: 'visual' | 'caption';
}

export async function analyzePrompt(draft: string, attachedContext = '') {
  const startedAt = performance.now();
  const proofread = await proofreadDraft(draft);
  const result = auditDraft({ draft, attachedContext, proofread });
  recordUsage('audit', [draft, attachedContext].filter(Boolean).join('\n\n'), result, startedAt);
  return { result, proofread };
}

export async function optimizePrompt(draft: string, attachedContext: string, proofread: ProofreadResult, editor?: LocalEditor): Promise<OptimizationResult> {
  const startedAt = performance.now();
  const quick = rewriteDraft({ draft, attachedContext, proofread });
  let result: OptimizationResult = { optimizedPrompt: quick.optimizedPrompt, logicBreakdown: quick.logicBreakdown };
  if (editor) {
    try {
      const revised = await editWithModel(proofread.text, attachedContext, editor, quick.category);
      result = {
        optimizedPrompt: [revised, attachedContext && `Reference material:\n${attachedContext}`].filter(Boolean).join('\n\n'),
        logicBreakdown: ['Rewrote the draft using the AI editor.'],
        method: 'ai',
      };
    } catch (error) {
      editor.signal.throwIfAborted();
      console.warn('AI rewrite unavailable:', error);
      result = { ...result, method: 'quick' };
    }
  }
  recordUsage('optimize', [draft, attachedContext].filter(Boolean).join('\n\n'), result, startedAt);
  return result;
}

export async function enhancePrompt(draft: string, editor?: LocalEditor): Promise<EnhancementResult> {
  const startedAt = performance.now();
  const proofread = await proofreadDraft(draft);
  const basic = rewriteDraft({ draft, proofread });
  let result: EnhancementResult = { enhancedPrompt: basic.optimizedPrompt, improvements: basic.logicBreakdown, category: basic.category };
  if (editor) {
    try {
      const rewrite = await editWithModel(proofread.text, '', editor, basic.category);
      result = { enhancedPrompt: rewrite, improvements: ['Rewrote the draft using the AI editor.'], category: 'AI rewrite' };
    } catch (error) {
      editor.signal.throwIfAborted();
      console.warn('AI rewrite unavailable:', error);
      result = { ...result, category: 'Quick rewrite' };
    }
  }
  recordUsage('enhance', draft, result, startedAt);
  return result;
}

export async function imageToPrompt(
  image: File,
  preview: string,
  caption?: { onStatus: (status: ModelStatus) => void; signal: AbortSignal },
): Promise<ImageToPromptResult> {
  const startedAt = performance.now();
  const visual = await inspectImage(preview);
  let result: ImageToPromptResult = { ...visual, mode: 'visual' };
  if (caption) {
    releaseIdleTextModel();
    const description = await runBrowserModel(image, caption.onStatus, caption.signal);
    result = { ...visual, generatedPrompt: description, visualAnalysis: [description, ...visual.visualAnalysis], mode: 'caption' };
  }
  recordUsage('image-to-prompt', '[Image upload; image not retained]', result, startedAt);
  return result;
}
