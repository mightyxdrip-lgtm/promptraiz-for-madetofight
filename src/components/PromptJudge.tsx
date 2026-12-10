import Terms from './Terms';
import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence, useMotionValue, useReducedMotion } from 'motion/react';
import { analyzePrompt, optimizePrompt, imageToPrompt, enhancePrompt, AnalysisResult, OptimizationResult, ImageToPromptResult, EnhancementResult } from '@/src/lib/prompt-ai';
import type { LocalEditor } from '@/src/lib/local-text-editor';
import { releaseIdleTextModel } from '@/src/lib/text-model';
import type { ProofreadResult } from '@/src/lib/proofread';
import { scanPromptSecurity } from '@/src/lib/heuristics';
import { Button, buttonVariants } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Sparkles, ShieldAlert, CheckCircle2, ArrowRight, Copy, RefreshCw, Wand2, Sun, Moon, Info, Monitor, Code2, Cpu, Layers, Zap, BookOpen, UserCircle, GitBranch, ListChecks, MessageSquare, ShieldCheck, AlertTriangle, XCircle, Plus, FileText, Trash2, Image as ImageIcon, Upload, Eye } from 'lucide-react';

const PROMPT_RECIPES = [
  {
    id: 'persona',
    name: 'Persona Pattern',
    icon: <UserCircle className="h-5 w-5" />,
    description: 'Assign a specific role to the AI.',
    template: (input: string) => `Act as an expert [Role]. Your task is to: ${input}\n\nPlease provide a professional and detailed response.`
  },
  {
    id: 'cot',
    name: 'Chain of Thought',
    icon: <GitBranch className="h-5 w-5" />,
    description: 'Encourage step-by-step reasoning.',
    template: (input: string) => `Please solve the following task by thinking step-by-step. \n\nTask: ${input}\n\nLet's think through this logically:`
  },
  {
    id: 'fewshot',
    name: 'Few-Shot',
    icon: <MessageSquare className="h-5 w-5" />,
    description: 'Provide examples for better alignment.',
    template: (input: string) => `Here are a few examples of how to perform this task:\nExample 1: [Input] -> [Output]\nExample 2: [Input] -> [Output]\n\nNow, perform the task for this input: ${input}`
  },
  {
    id: 'stepbystep',
    name: 'Step-by-Step',
    icon: <ListChecks className="h-5 w-5" />,
    description: 'Break tasks into numbered steps.',
    template: (input: string) => `Break down the following task into a clear, numbered sequence of steps: ${input}`
  }
];

const CRITERIA_DESCRIPTIONS: Record<keyof AnalysisResult['criteria'], string> = {
  clarity: "Measures how unambiguous and easy to understand the core task is. High clarity prevents AI confusion.",
  context: "Evaluates the background information provided. Good context helps the AI understand the 'why' behind the request.",
  constraints: "Checks for explicit requirements, limits, and success criteria.",
  persona: "Checks whether a role or audience guides the response. A role is optional.",
  tone: "Assesses the specification of output style, format (like Markdown/JSON), and emotional quality."
};

type Theme = 'dark' | 'light' | 'classic';

const ShieldBadge = ({ score }: { score: number }) => (
  <div className="relative group">
    <div className="absolute -inset-1 bg-emerald-500/20 rounded-full blur opacity-0 group-hover:opacity-100 transition-opacity" />
    <ShieldCheck className={cn(
      "h-4 w-4 relative z-10",
      score >= 90 ? "text-emerald-400" : score >= 70 ? "text-amber-400" : "text-red-400"
    )} />
  </div>
);

// Keep text and input surfaces on a flat plane for crisp rendering.
const Tilt = ({ children }: { children: React.ReactNode }) => <div>{children}</div>;

export default function PromptJudge() {
  const [prompt, setPrompt] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const modelRun = React.useRef<AbortController | null>(null);
  const reducedMotion = useReducedMotion();
  const customCursor = !reducedMotion && matchMedia('(hover: hover) and (pointer: fine) and (min-width: 768px)').matches;
  const [audit, setAudit] = useState<{ draft: string; context: string; result: AnalysisResult; proofread: ProofreadResult } | null>(null);
  const [useAI, setUseAI] = useState(false);
  const [gpuReady, setGpuReady] = useState(false);
  useEffect(() => {
    let active = true;
    // Avoid starting the large desktop model from memory-constrained devices.
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    if (matchMedia('(pointer: coarse)').matches || (memory !== undefined && memory < 8)) return;
    navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' }).then(adapter => {
      if (active) setGpuReady(Boolean(adapter?.features.has('shader-f16') && !adapter.info?.isFallbackAdapter));
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  const [checkingText, setCheckingText] = useState(false);
  const [optimizedResult, setOptimizedResult] = useState<OptimizationResult | null>(null);
  const [theme, setTheme] = useState<Theme>('dark');
  const [errorDialog, setErrorDialog] = useState<{ open: boolean; title: string; message: string; solution: string } | null>(null);
  const [attachedFiles, setAttachedFiles] = useState<{ name: string; content: string }[]>([]);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  
  // Image-to-Prompt State
  const [activeTab, setActiveTab] = useState('audit');
  const [selectedImage, setSelectedImage] = useState<File | null>(null);
  const [isGeneratingFromImage, setIsGeneratingFromImage] = useState(false);
  const [preview, setPreview] = useState('');
  useEffect(() => {
    if (!selectedImage) {
      setPreview('');
      return;
    }
    const url = URL.createObjectURL(selectedImage);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [selectedImage]);
  const [imageToPromptResult, setImageToPromptResult] = useState<ImageToPromptResult | null>(null);
  const imageInputRef = React.useRef<HTMLInputElement>(null);

  // Enhance State
  const [enhanceInput, setEnhanceInput] = useState('');
  const [enhancementResult, setEnhancementResult] = useState<EnhancementResult | null>(null);

  // Drag-and-Drop State
  const [isDragging, setIsDragging] = useState(false);
  const dragCounter = React.useRef(0);

  const [cursorVisible, setCursorVisible] = useState(false);

  // High-performance motion values for cursor
  const mouseX = useMotionValue(0);
  const mouseY = useMotionValue(0);
  
  useEffect(() => {
    if (!customCursor) return;
    let pointerInPage = false;
    const handleMouseMove = (e: MouseEvent) => {
      mouseX.set(e.clientX);
      mouseY.set(e.clientY);
      if (!pointerInPage) {
        pointerInPage = true;
        setCursorVisible(true);
      }
    };
    const hideCursor = () => {
      pointerInPage = false;
      setCursorVisible(false);
    };
    const handleMouseOut = (e: MouseEvent) => { if (e.relatedTarget === null) hideCursor(); };
    const handleVisibility = () => { if (document.hidden) hideCursor(); };
    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    document.documentElement.addEventListener('mouseleave', hideCursor);
    window.addEventListener('mouseout', handleMouseOut);
    window.addEventListener('blur', hideCursor);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      document.documentElement.removeEventListener('mouseleave', hideCursor);
      window.removeEventListener('mouseout', handleMouseOut);
      window.removeEventListener('blur', hideCursor);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [customCursor, mouseX, mouseY]);

  useEffect(() => {
    const root = window.document.documentElement;
    root.classList.remove('dark', 'light', 'classic');
    root.classList.add(theme);
  }, [theme]);

  const toggleTheme = () => {
    setTheme(prev => {
      if (prev === 'dark') return 'light';
      if (prev === 'light') return 'classic';
      return 'dark';
    });
  };

  const busy = isGeneratingFromImage || checkingText;
  const attachedContext = React.useMemo(() => attachedFiles.length
    ? `[Attached Files Content]:\n${attachedFiles.map(file => `--- File: ${file.name} ---\n${file.content}`).join('\n\n')}`
    : '', [attachedFiles]);
  const result = audit?.draft === prompt.trim() && audit.context === attachedContext ? audit.result : null;

  async function runTextEdit(action: (editor?: LocalEditor) => Promise<void>) {
    const controller = new AbortController();
    modelRun.current = controller;
    setNotice(null);
    setCheckingText(true);
    try {
      await action(useAI ? { signal: controller.signal, onStatus: setStatus } : undefined);
    } catch (error) {
      if (controller.signal.aborted) {
        setNotice('AI edit canceled.');
      } else {
        console.warn('Prompt editing failed:', error);
        setNotice(useAI ? 'The AI editor could not finish. Switch to Quick edit to continue.' : 'Could not edit this prompt. Try again.');
      }
    } finally {
      modelRun.current = null;
      setStatus(null);
      setCheckingText(false);
    }
  }

  async function handleAnalyze() {
    if (busy) return;
    const draft = prompt.trim();
    if (!draft && !attachedContext) return;
    const security = scanPromptSecurity(`${draft}\n${attachedContext}`);
    if (!security.isSecure && security.securityScore <= 50) {
      setErrorDialog({
        open: true,
        title: "Security Violation Blocked",
        message: `This prompt or attached files contain high-risk patterns: ${security.warnings.join(", ")}.`,
        solution: "Please remove requests for malicious activities or private data extraction."
      });
      return;
    }
    if (!attachedContext && draft.split(/\s+/).length <= 1) {
      setErrorDialog({
        open: true,
        title: "Add a specific task",
        message: "The prompt needs more detail to be audited.",
        solution: "Say what you want the AI to do. For example, “Write an email asking for a delivery update.”"
      });
      return;
    }
    setAudit(null);
    setOptimizedResult(null);
    await runTextEdit(async () => {
      const checked = await analyzePrompt(draft, attachedContext);
      setAudit({ draft, context: attachedContext, ...checked });
    });
  }

  async function handleOptimize() {
    if (busy || !result || !audit) return;
    await runTextEdit(async editor => {
      const optimized = await optimizePrompt(audit.draft, audit.context, audit.proofread, editor);
      setOptimizedResult(optimized);
      if (optimized.method === 'quick') setNotice('AI edit couldn’t finish reliably. Showing a Quick edit instead.');
    });
  }

  async function handleEnhance() {
    if (busy || !enhanceInput.trim()) return;
    setEnhancementResult(null);
    await runTextEdit(async editor => {
      const enhanced = await enhancePrompt(enhanceInput.trim(), editor);
      setEnhancementResult(enhanced);
      if (enhanced.category === 'Quick rewrite') setNotice('AI edit couldn’t finish reliably. Showing a Quick edit instead.');
    });
  }

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files) return;

    Array.from(files).forEach((file: File) => {
      const reader = new FileReader();
      reader.onload = (event) => {
        const content = event.target?.result as string;
        setAttachedFiles(prev => [...prev, { name: file.name, content }]);
      };
      reader.readAsText(file);
    });
    
    // Reset input
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const removeFile = (index: number) => {
    setAttachedFiles(prev => prev.filter((_, i) => i !== index));
  };

  const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml'];

  const processDroppedFiles = (files: FileList | File[]) => {
    if (modelRun.current) return;
    Array.from(files).forEach((file) => {
      if (IMAGE_TYPES.includes(file.type)) {
        selectImage(file);
        setActiveTab('image');
      } else {
        const reader = new FileReader();
        reader.onload = (event) => {
          const content = event.target?.result as string;
          setAttachedFiles(prev => [...prev, { name: file.name, content }]);
        };
        reader.readAsText(file);
      }
    });
  };

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter.current++;
    if (e.dataTransfer.types.includes('Files')) {
      setIsDragging(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter.current--;
    if (dragCounter.current === 0) {
      setIsDragging(false);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter.current = 0;
    setIsDragging(false);
    if (e.dataTransfer.files.length > 0) {
      processDroppedFiles(e.dataTransfer.files);
    }
  };

  // Global drag listeners for cross-area drops
  useEffect(() => {
    const onDragEnter = (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer?.types.includes('Files')) {
        dragCounter.current++;
        setIsDragging(true);
      }
    };
    const onDragLeave = (e: DragEvent) => {
      e.preventDefault();
      dragCounter.current--;
      if (dragCounter.current <= 0) {
        dragCounter.current = 0;
        setIsDragging(false);
      }
    };
    const onDragOver = (e: DragEvent) => { e.preventDefault(); };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      dragCounter.current = 0;
      setIsDragging(false);
      if (e.dataTransfer?.files.length) {
        processDroppedFiles(e.dataTransfer.files);
      }
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, []);

  function selectImage(file: File | null) {
    setSelectedImage(file);
    setImageToPromptResult(null);
    setNotice(null);
  }

  function handleImageUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file) selectImage(file);
    event.target.value = '';
  }

  async function handleImageToPrompt(useCaption: boolean) {
    if (busy || !selectedImage || !preview) return;
    const controller = new AbortController();
    modelRun.current = controller;
    setNotice(null);
    setStatus(useCaption ? 'Getting the image model ready…' : 'Reading the image…');
    setIsGeneratingFromImage(true);
    try {
      const caption = useCaption ? { onStatus: setStatus, signal: controller.signal } : undefined;
      setImageToPromptResult(await imageToPrompt(selectedImage, preview, caption));
    } catch {
      if (useCaption) {
        setNotice(controller.signal.aborted ? 'AI caption canceled.' : 'AI caption unavailable. You can still create a visual prompt.');
      } else {
        setErrorDialog({
          open: true,
          title: 'Image analysis failed',
          message: 'Your browser could not read this image.',
          solution: 'Try a smaller PNG, JPG, or WebP image.',
        });
      }
    } finally {
      modelRun.current = null;
      setIsGeneratingFromImage(false);
      setStatus(null);
    }
  }

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
  };

  return (
    <TooltipProvider>
      <div className={cn("prompt-workspace min-h-screen relative overflow-hidden", customCursor && cursorVisible && "custom-cursor-active")}>
        {customCursor && cursorVisible && (
          <motion.div
            aria-hidden="true"
            className="fixed top-0 left-0 h-6 w-6 rounded-full border border-foreground/60 pointer-events-none z-[9999]"
            style={{ x: mouseX, y: mouseY, translateX: "-50%", translateY: "-50%" }}
          >
            <span className="absolute left-1/2 top-1/2 h-1 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground" />
          </motion.div>
        )}

        {/* Error Dialog */}
        <Dialog open={!!errorDialog?.open} onOpenChange={(open) => setErrorDialog(prev => prev ? { ...prev, open } : null)}>
          <DialogContent className="glass-card premium-border border-red-500/20 max-w-md">
            <DialogHeader className="space-y-4">
              <div className="w-12 h-12 rounded-full bg-red-500/10 flex items-center justify-center mx-auto">
                <XCircle className="h-6 w-6 text-red-500" />
              </div>
              <DialogTitle className="text-center text-xl font-normal tracking-tight">{errorDialog?.title}</DialogTitle>
              <DialogDescription className="text-center text-foreground/60 leading-relaxed">
                {errorDialog?.message}
              </DialogDescription>
            </DialogHeader>
            <div className="bg-foreground/5 p-4 rounded-xl border border-foreground/5 space-y-2">
              <p className="text-[10px] uppercase tracking-widest text-primary font-mono font-bold">Recommended Solution</p>
              <p className="text-sm text-foreground/80 leading-relaxed italic">
                {errorDialog?.solution}
              </p>
            </div>
            <DialogFooter>
              <Button onClick={() => setErrorDialog(null)} className="w-full bg-foreground text-background hover:bg-foreground/90 rounded-full">
                Got it
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-[42rem] bg-[radial-gradient(ellipse_at_top,rgba(var(--primary-rgb),0.11),transparent_65%)]" />

        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-12 space-y-12 relative z-20">
          {/* Hero Section */}
          <motion.div 
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="text-center space-y-8 py-12 relative"
          >
            <div className="flex items-center justify-center gap-4 relative">
              <Badge variant="outline" className="px-5 py-1.5 border-primary/30 text-primary font-mono tracking-[0.2em] uppercase text-[10px] backdrop-blur-md bg-primary/5 rich-glow">
                Professional Grade Analysis
              </Badge>
              
              {/* Theme Toggle - Now aligned with Badge */}
              <div className="absolute right-0 top-1/2 -translate-y-1/2">
                <Tooltip>
                  <TooltipTrigger
                    onClick={toggleTheme}
                    className={cn(
                      buttonVariants({ variant: "ghost", size: "icon" }),
                      "rounded-full w-10 h-10 bg-foreground/5 hover:bg-foreground/10 text-foreground transition-all border border-foreground/10 backdrop-blur-md hover:scale-110 active:scale-95"
                    )}
                  >
                    {theme === 'dark' && <Sun className="h-4 w-4" />}
                    {theme === 'light' && <Moon className="h-4 w-4" />}
                    {theme === 'classic' && <Monitor className="h-4 w-4" />}
                  </TooltipTrigger>
                  <TooltipContent>
                    Switch to {theme === 'dark' ? 'Light' : theme === 'light' ? 'Classic' : 'Dark'} Theme
                  </TooltipContent>
                </Tooltip>
              </div>
            </div>

            <div className="space-y-4">
              <h1 className="text-[clamp(3.5rem,13vw,10rem)] font-light tracking-tighter text-foreground text-glow leading-none select-none">
                Promp<span className="font-serif italic opacity-80">traitz</span>
              </h1>
              <p className="text-foreground/70 max-w-2xl mx-auto text-xl font-normal leading-relaxed backdrop-blur-sm rounded-2xl p-6 border border-foreground/5 shadow-2xl">
                Check what your prompt is missing and turn it into clearer instructions.
              </p>
              <div className="pt-4">
                <Button 
                  variant="ghost" 
                  className="text-foreground/65 hover:text-primary transition-colors group"
                  onClick={() => document.getElementById('engineering-showcase')?.scrollIntoView({ behavior: 'smooth' })}
                >
                  Learn about our Engineering
                  <ArrowRight className="ml-2 h-4 w-4 group-hover:translate-x-1 transition-transform" />
                </Button>
              </div>
            </div>
          </motion.div>

          {/* Tabs Navigation */}
          <div className="flex justify-center mb-8">
            <Tabs value={activeTab} onValueChange={(val) => {
              if (busy) return;
              setNotice(null);
              setActiveTab(val);
              if (val === 'image') releaseIdleTextModel();
            }} className="w-full max-w-2xl">
              <TabsList className="grid w-full grid-cols-[1fr_.8fr_1.5fr] group-data-horizontal/tabs:h-auto min-h-11 bg-foreground/5 p-1 rounded-full border border-foreground/10 backdrop-blur-md">
                <TabsTrigger disabled={busy} value="audit" className="rounded-full data-active:bg-primary data-active:text-primary-foreground transition-all duration-300">
                  <Zap className="h-4 w-4 mr-2" />
                  Audit & Optimize
                </TabsTrigger>
                <TabsTrigger disabled={busy} value="enhance" className="rounded-full data-active:bg-primary data-active:text-primary-foreground transition-all duration-300">
                  <Wand2 className="h-4 w-4 mr-2" />
                  Enhance
                </TabsTrigger>
                <TabsTrigger disabled={busy} value="image" className="rounded-full data-active:bg-primary data-active:text-primary-foreground transition-all duration-300">
                  <ImageIcon className="h-4 w-4 mr-2" />
                  <span className="flex flex-col sm:flex-row sm:items-center sm:gap-1 leading-tight">Image-to-Prompt <span className="text-[10px] sm:text-xs font-normal">(Still in beta)</span></span>
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>

          <p className="mb-5 text-center text-xs text-muted-foreground">
            {activeTab === 'image' ? 'Create a prompt from the image’s colors and composition.' : 'Check wording, spelling, and prompt clarity on your device.'}
          </p>
          {activeTab !== 'image' && gpuReady && (
            <div className="mb-5 flex flex-wrap items-center justify-center gap-2 text-sm">
              <Button size="sm" variant={useAI ? 'outline' : 'secondary'} aria-pressed={!useAI} disabled={busy} onClick={() => { setUseAI(false); setNotice(null); setOptimizedResult(null); setEnhancementResult(null); releaseIdleTextModel(); }}>
                Quick edit
              </Button>
              <Button size="sm" variant={useAI ? 'secondary' : 'outline'} aria-pressed={useAI} disabled={busy} onClick={() => { setUseAI(true); setNotice(null); setOptimizedResult(null); setEnhancementResult(null); }}>
                <Sparkles className="h-4 w-4" /> AI edit
              </Button>
              {useAI && <span className="basis-full text-center text-xs text-muted-foreground">First use may take longer. The model runs on your device for Optimize and Enhance.</span>}
            </div>
          )}
          {(notice || status || checkingText) && (
            <div className="mb-5 flex flex-wrap items-center justify-center gap-2 text-center text-sm text-muted-foreground">
              <p role="status">{status || (checkingText ? 'Checking wording and spelling…' : notice)}</p>
              {(isGeneratingFromImage || (checkingText && useAI)) && <Button variant="ghost" size="sm" onClick={() => modelRun.current?.abort()}>Cancel</Button>}
            </div>
          )}

          <Tabs value={activeTab} className="w-full">
            <TabsContent value="audit">
              {/* Input Section */}
              <motion.div
                initial={{ opacity: 0, scale: 0.98 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ delay: 0.2 }}
                className="relative group"
              >
                <div className="absolute -inset-1 bg-gradient-to-r from-primary/20 via-transparent to-primary/20 rounded-3xl blur-2xl opacity-0 group-hover:opacity-100 transition-opacity duration-500" />
                <Tilt>
                  <Card 
                    className={cn(
                      "glass-card premium-border overflow-hidden relative transition-all duration-500"
                    )}
                    onDragEnter={handleDragEnter}
                    onDragLeave={handleDragLeave}
                    onDragOver={handleDragOver}
                    onDrop={handleDrop}
                  >
                    <CardContent className="p-0">
                    <div className="relative">

                      {/* Drag Overlay */}
                      <AnimatePresence>
                        {isDragging && (
                          <motion.div
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-primary/10 backdrop-blur-sm border-2 border-dashed border-primary/40 rounded-xl"
                          >
                            <Upload className="h-12 w-12 text-primary mb-3 animate-bounce" />
                            <p className="text-lg font-medium text-primary">Drop files here</p>
                            <p className="text-sm text-foreground/70 mt-1">Images → Image-to-Prompt | Text → Attach</p>
                          </motion.div>
                        )}
                      </AnimatePresence>
                      
                      {/* Attached Files List */}
                      {attachedFiles.length > 0 && (
                        <div className="px-8 pt-6 flex flex-wrap gap-2">
                          <AnimatePresence>
                            {attachedFiles.map((file, idx) => (
                              <motion.div
                                key={`${file.name}-${idx}`}
                                initial={{ opacity: 0, scale: 0.8 }}
                                animate={{ opacity: 1, scale: 1 }}
                                exit={{ opacity: 0, scale: 0.8 }}
                                className="flex items-center gap-2 bg-primary/10 border border-primary/20 rounded-lg px-3 py-1.5 group/file"
                              >
                                <FileText className="h-3.5 w-3.5 text-primary" />
                                <span className="text-xs font-medium text-foreground/80 max-w-[150px] truncate">{file.name}</span>
                                <button 
                                  onClick={() => removeFile(idx)}
                                  className="opacity-0 group-hover/file:opacity-100 transition-opacity p-0.5 hover:bg-red-500/20 rounded"
                                >
                                  <Trash2 className="h-3 w-3 text-red-500" />
                                </button>
                              </motion.div>
                            ))}
                          </AnimatePresence>
                        </div>
                      )}

                      <Textarea
                        placeholder="Paste your prompt here for a professional audit..."
                        className={cn(
                          "min-h-[200px] bg-transparent border-none text-xl p-8 focus-visible:ring-0 resize-none placeholder:text-foreground/45 text-foreground/90 leading-relaxed",
                          attachedFiles.length > 0 && "pt-4"
                        )}
                        value={prompt}
                        readOnly={checkingText}
                        onChange={(e) => setPrompt(e.target.value)}
                      />
                      
                      <div className="absolute bottom-6 left-6">
                        <input 
                          type="file" 
                          ref={fileInputRef} 
                          onChange={handleFileUpload} 
                          className="hidden" 
                          multiple
                        />
                        <Tooltip>
                          <TooltipTrigger
                            onClick={() => fileInputRef.current?.click()}
                            className={cn(
                              buttonVariants({ variant: "ghost", size: "icon" }),
                              "rounded-full w-10 h-10 bg-foreground/5 hover:bg-foreground/10 text-foreground transition-all border border-foreground/10 backdrop-blur-md hover:scale-110 active:scale-95"
                            )}
                          >
                            <Plus className="h-5 w-5" />
                          </TooltipTrigger>
                          <TooltipContent>Attach Files</TooltipContent>
                        </Tooltip>
                      </div>

                      <div className="absolute bottom-6 right-6 flex items-center gap-4">

                        <Button 
                          onClick={handleAnalyze} 
                          disabled={busy || (!prompt.trim() && attachedFiles.length === 0)}
                          className="bg-foreground text-background hover:bg-foreground/90 px-8 py-6 rounded-full text-md font-medium transition-all hover:scale-105 active:scale-95 disabled:opacity-50"
                        >
                            Analyze Prompt
                              <ArrowRight className="ml-2 h-5 w-5" />
                        </Button>

                      </div>
                    </div>
                  </CardContent>
                </Card>
              </Tilt>
            </motion.div>
          </TabsContent>

          <TabsContent value="enhance">
            <motion.div
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ delay: 0.2 }}
              className="relative group"
            >
              <div className="absolute -inset-1 bg-gradient-to-r from-primary/20 via-transparent to-primary/20 rounded-3xl blur-2xl opacity-0 group-hover:opacity-100 transition-opacity duration-500" />
              <Tilt>
                <Card className={cn(
                  "glass-card premium-border overflow-hidden relative transition-all duration-500"
                )}>
                  <CardContent className="p-0">
                    <div className="relative">
                      <Textarea
                        placeholder="Paste your rough prompt here to transform it into a production-grade prompt..."
                        className="min-h-[200px] bg-transparent border-none text-xl p-8 focus-visible:ring-0 resize-none placeholder:text-foreground/45 text-foreground/90 leading-relaxed"
                        value={enhanceInput}
                        readOnly={checkingText}
                        onChange={(e) => { setEnhanceInput(e.target.value); setEnhancementResult(null); }}
                      />
                      <div className="absolute bottom-6 right-6">

                          <Button 
                            onClick={handleEnhance} 
                            disabled={busy || !enhanceInput.trim()}
                            className="bg-foreground text-background hover:bg-foreground/90 px-8 py-6 rounded-full text-md font-medium transition-all hover:scale-105 active:scale-95 disabled:opacity-50"
                          >
                            <Wand2 className="mr-2 h-5 w-5" />
                              Enhance Prompt
                          </Button>

                      </div>
                    </div>
                  </CardContent>
                </Card>
              </Tilt>
            </motion.div>

            {/* Enhancement Results */}
            <AnimatePresence>
              {enhancementResult && (
                <motion.div
                  initial={{ opacity: 0, y: 40 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="mt-12 space-y-8"
                >
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                    <div className="lg:col-span-2 space-y-6">
                      <Card className="glass-card premium-border overflow-hidden">
                        <CardHeader className="border-b border-foreground/5 bg-foreground/5">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-3">
                              <div className="p-2 rounded-lg bg-primary/10">
                                <Wand2 className="h-5 w-5 text-primary" />
                              </div>
                              <div>
                                <CardTitle className="text-lg font-normal tracking-tight">Enhanced Prompt</CardTitle>
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <Badge variant="outline" className="text-[10px] uppercase tracking-widest border-primary/20 text-primary/60 font-mono">
                                {enhancementResult.category}
                              </Badge>
                              <Button 
                                variant="ghost" 
                                size="sm" 
                                onClick={() => copyToClipboard(enhancementResult.enhancedPrompt)}
                                className="rounded-full hover:bg-primary/10 hover:text-primary"
                              >
                                <Copy className="h-4 w-4 mr-2" />
                                Copy
                              </Button>
                            </div>
                          </div>
                        </CardHeader>
                        <CardContent className="p-8">
                          <p className="text-lg text-foreground/90 leading-relaxed font-normal whitespace-pre-wrap">
                            {enhancementResult.enhancedPrompt}
                          </p>
                        </CardContent>
                      </Card>
                    </div>

                    <div className="lg:col-span-1 space-y-6">
                      <Card className="glass-card premium-border">
                        <CardHeader>
                          <CardTitle className="text-foreground/60 text-xs uppercase tracking-widest font-mono">Improvements</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-4">
                          {enhancementResult.improvements.length === 0 && (
                            <p className="text-sm text-muted-foreground">No change suggested for this draft.</p>
                          )}
                          {enhancementResult.improvements.map((point, idx) => (
                            <div key={idx} className="flex items-start gap-3 p-4 rounded-xl bg-foreground/5 border border-foreground/5">
                              <div className="mt-1">
                                <CheckCircle2 className="h-4 w-4 text-primary" />
                              </div>
                              <p className="text-sm text-foreground/80 leading-relaxed">{point}</p>
                            </div>
                          ))}
                        </CardContent>
                      </Card>

                      <Button 
                        onClick={() => {
                          setEnhanceInput(enhancementResult.enhancedPrompt);
                          setEnhancementResult(null);
                        }}
                        className="w-full bg-foreground/10 text-foreground hover:bg-foreground/20 rounded-full"
                      >
                        <RefreshCw className="h-4 w-4 mr-2" />
                        Re-Enhance
                      </Button>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </TabsContent>

          <TabsContent value="image">
              <motion.div
                initial={{ opacity: 0, scale: 0.98 }}
                animate={{ opacity: 1, scale: 1 }}
                className="relative group"
              >
                <div className="absolute -inset-1 bg-gradient-to-r from-primary/20 via-transparent to-primary/20 rounded-3xl blur-2xl opacity-0 group-hover:opacity-100 transition-opacity duration-500" />
                <Tilt>
                  <Card className={cn(
                    "glass-card premium-border overflow-hidden relative transition-all duration-500 min-h-[400px] flex flex-col",
                    isGeneratingFromImage && "ring-2 ring-primary/20 shadow-[0_0_50px_-12px_rgba(var(--primary),0.3)]"
                  )}>
                    <CardContent className="p-8 flex-1 flex flex-col items-center justify-center space-y-6">
                      <input 
                        type="file" 
                        ref={imageInputRef} 
                        onChange={handleImageUpload} 
                        accept="image/*"
                        className="hidden" 
                      />
                      
                      {!selectedImage ? (
                        <motion.div 
                          whileHover={{ scale: 1.02 }}
                          whileTap={{ scale: 0.98 }}
                          onClick={() => imageInputRef.current?.click()}
                          className="w-full max-w-md aspect-video rounded-2xl border-2 border-dashed border-foreground/10 bg-foreground/5 flex flex-col items-center justify-center cursor-pointer hover:bg-foreground/10 hover:border-primary/30 transition-all group/upload"
                        >
                          <div className="w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center mb-4 group-hover/upload:scale-110 transition-transform">
                            <Upload className="h-8 w-8 text-primary" />
                          </div>
                          <p className="text-lg font-normal text-foreground/60">Drop your image here or <span className="text-primary font-medium">browse</span></p>
                          <p className="text-xs text-foreground/60 mt-2 uppercase tracking-widest">Supports PNG, JPG, WEBP</p>
                        </motion.div>
                      ) : (
                        <div className="w-full space-y-6">
                          <div className="relative w-full max-w-2xl mx-auto aspect-video rounded-2xl overflow-hidden border border-foreground/10 shadow-2xl group/preview">
                            <img src={preview} alt="Selected" className="w-full h-full object-contain bg-black/20" />
                            <div className="absolute inset-x-0 bottom-0 bg-black/50 flex flex-wrap justify-center gap-2 p-2">
                              <Button variant="secondary" size="sm" onClick={() => imageInputRef.current?.click()} disabled={busy} className="rounded-full">
                                <RefreshCw className="h-4 w-4 mr-2" />
                                Change Image
                              </Button>
                              <Button variant="destructive" size="sm" onClick={() => selectImage(null)} disabled={busy} className="rounded-full">
                                <Trash2 className="h-4 w-4 mr-2" />
                                Remove
                              </Button>
                            </div>
                          </div>

                          <div className="flex flex-wrap justify-center gap-3">
                            <Button onClick={() => handleImageToPrompt(false)} disabled={busy || !preview}>
                              <Sparkles className="h-4 w-4" /> Create Visual Prompt
                            </Button>
                            {'gpu' in navigator && (
                              <Button variant="outline" onClick={() => handleImageToPrompt(true)} disabled={busy || !preview}>
                                Describe with AI
                              </Button>
                            )}
                          </div>
                          {'gpu' in navigator && <p className="text-center text-xs text-muted-foreground">The first AI caption may take a little longer.</p>}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                </Tilt>
              </motion.div>

              {/* Image-to-Prompt Results */}
              <AnimatePresence>
                {imageToPromptResult && (
                  <motion.div
                    initial={{ opacity: 0, y: 40 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="mt-12 space-y-8"
                  >
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                      <div className="lg:col-span-2 space-y-6">
                        <Card className="glass-card premium-border overflow-hidden">
                          <CardHeader className="border-b border-foreground/5 bg-foreground/5">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-3">
                                <div className="p-2 rounded-lg bg-primary/10">
                                  <Code2 className="h-5 w-5 text-primary" />
                                </div>
                                <div>
                                  <CardTitle className="text-lg font-normal tracking-tight">Generated Prompt</CardTitle>
                                  <p className="text-xs text-foreground/65 uppercase tracking-widest font-mono">Visual Reconstruction</p>
                                </div>
                              </div>
                              <div className="flex items-center gap-2">
                                <Badge variant="outline">
                                  {imageToPromptResult.mode === 'caption' ? 'AI caption' : 'Colors and composition'}
                                </Badge>
                                <Button 
                                  variant="ghost" 
                                  size="sm" 
                                  onClick={() => copyToClipboard(imageToPromptResult.generatedPrompt)}
                                  className="rounded-full hover:bg-primary/10 hover:text-primary"
                                >
                                  <Copy className="h-4 w-4 mr-2" />
                                  Copy
                                </Button>
                              </div>
                            </div>
                          </CardHeader>
                          <CardContent className="p-8 space-y-6">
                            <div>
                              <p className="text-[10px] uppercase tracking-widest text-primary font-mono font-bold mb-2">Main Prompt</p>
                              <p className="text-lg text-foreground/90 leading-relaxed font-normal whitespace-pre-wrap">
                                {imageToPromptResult.generatedPrompt}
                              </p>
                            </div>
                            {imageToPromptResult.negativePrompt && (
                              <div className="p-4 rounded-xl bg-red-500/5 border border-red-500/10">
                                <p className="text-[10px] uppercase tracking-widest text-red-400 font-mono font-bold mb-2">Negative Prompt</p>
                                <p className="text-sm text-foreground/70 leading-relaxed font-normal">
                                  {imageToPromptResult.negativePrompt}
                                </p>
                              </div>
                            )}
                            <div className="flex gap-4 flex-wrap">
                              <Button 
                                onClick={() => {
                                  setPrompt(imageToPromptResult.generatedPrompt);
                                  setActiveTab('audit');
                                  window.scrollTo({ top: 0, behavior: 'smooth' });
                                }}
                                className="bg-foreground/10 text-foreground hover:bg-foreground/20 rounded-full"
                              >
                                <Zap className="h-4 w-4 mr-2" />
                                Audit this Prompt
                              </Button>
                              <Button 
                                onClick={() => {
                                  setEnhanceInput(imageToPromptResult.generatedPrompt);
                                  setActiveTab('enhance');
                                  window.scrollTo({ top: 0, behavior: 'smooth' });
                                }}
                                className="bg-foreground/10 text-foreground hover:bg-foreground/20 rounded-full"
                              >
                                <Wand2 className="h-4 w-4 mr-2" />
                                Enhance this Prompt
                              </Button>
                            </div>
                          </CardContent>
                        </Card>
                      </div>

                      <div className="lg:col-span-1 space-y-6">
                        <Card className="glass-card premium-border">
                          <CardHeader>
                            <CardTitle className="text-foreground/60 text-xs uppercase tracking-widest font-mono">Visual Analysis</CardTitle>
                          </CardHeader>
                          <CardContent className="space-y-4">
                            {imageToPromptResult.visualAnalysis.map((point, idx) => (
                              <div key={idx} className="flex items-start gap-3 p-4 rounded-xl bg-foreground/5 border border-foreground/5">
                                <div className="mt-1">
                                  <Eye className="h-4 w-4 text-primary" />
                                </div>
                                <p className="text-sm text-foreground/80 leading-relaxed">{point}</p>
                              </div>
                            ))}
                          </CardContent>
                        </Card>

                        {(imageToPromptResult.style || imageToPromptResult.camera || imageToPromptResult.lighting || imageToPromptResult.colorPalette) && (
                          <Card className="glass-card premium-border">
                            <CardHeader>
                              <CardTitle className="text-foreground/60 text-xs uppercase tracking-widest font-mono">Technical Details</CardTitle>
                            </CardHeader>
                            <CardContent className="space-y-4">
                              {imageToPromptResult.style && (
                                <div className="p-3 rounded-lg bg-foreground/5">
                                  <p className="text-[10px] uppercase tracking-widest text-primary font-mono mb-1">Style</p>
                                  <p className="text-sm text-foreground/80">{imageToPromptResult.style}</p>
                                </div>
                              )}
                              {imageToPromptResult.camera && (
                                <div className="p-3 rounded-lg bg-foreground/5">
                                  <p className="text-[10px] uppercase tracking-widest text-primary font-mono mb-1">Camera</p>
                                  <p className="text-sm text-foreground/80">{imageToPromptResult.camera}</p>
                                </div>
                              )}
                              {imageToPromptResult.lighting && (
                                <div className="p-3 rounded-lg bg-foreground/5">
                                  <p className="text-[10px] uppercase tracking-widest text-primary font-mono mb-1">Lighting</p>
                                  <p className="text-sm text-foreground/80">{imageToPromptResult.lighting}</p>
                                </div>
                              )}
                              {imageToPromptResult.colorPalette && imageToPromptResult.colorPalette.length > 0 && (
                                <div className="p-3 rounded-lg bg-foreground/5">
                                  <p className="text-[10px] uppercase tracking-widest text-primary font-mono mb-2">Color Palette</p>
                                  <div className="flex flex-wrap gap-2">
                                    {imageToPromptResult.colorPalette.map((color, idx) => (
                                      <Badge key={idx} variant="outline" className="text-xs border-foreground/10">
                                        {color}
                                      </Badge>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </CardContent>
                          </Card>
                        )}
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </TabsContent>
          </Tabs>

        {/* Results Section */}
        <AnimatePresence mode="wait">
          {activeTab === 'audit' && result && (
            <motion.div
              initial={{ opacity: 0, y: 40 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -40 }}
              className="grid grid-cols-1 lg:grid-cols-3 gap-8"
            >
              {/* Left Column: Scores */}
              <div className="lg:col-span-1 space-y-6">
                <Tilt>
                  <Card className="glass-card premium-border">
                    <CardHeader>
                      <CardTitle className="text-foreground/60 text-xs uppercase tracking-widest font-mono">Prompt Score</CardTitle>
                      <CardDescription className="text-xs">{result.category} · Estimate</CardDescription>
                    </CardHeader>
                    <CardContent className="text-center pb-8 relative overflow-hidden">
                      <div className="absolute inset-0 bg-primary/5 blur-3xl rounded-full -translate-y-1/2" />
                      <div className="text-8xl font-normal text-foreground mb-2 relative z-10 text-glow">
                        {result.overallScore}<span className="text-foreground/50 text-4xl">/100</span>
                      </div>
                      <Progress value={result.overallScore} className="h-1.5 bg-foreground/5 relative z-10" />
                    </CardContent>
                  </Card>
                </Tilt>

                <Tilt>
                  <Card className="glass-card premium-border">
                    <CardHeader>
                      <CardTitle className="text-foreground/60 text-xs uppercase tracking-widest font-mono">Criteria Breakdown</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-6">
                      {(Object.entries(result.criteria) as [keyof AnalysisResult['criteria'], number][]).map(([key, value]) => (
                        <div key={key} className="space-y-2">
                          <div className="flex justify-between items-center text-xs uppercase tracking-wider text-foreground/65">
                            <Tooltip>
                              <TooltipTrigger className="flex items-center gap-1 cursor-help hover:text-foreground/60 transition-colors">
                                <span>{key}</span>
                                <Info className="h-3 w-3" />
                              </TooltipTrigger>
                              <TooltipContent className="max-w-[200px] bg-foreground text-background border-none p-3 text-xs leading-relaxed">
                                {CRITERIA_DESCRIPTIONS[key]}
                              </TooltipContent>
                            </Tooltip>
                            <span className="text-foreground">{value}/10</span>
                          </div>
                          <Progress value={value * 10} className="h-1 bg-foreground/5" />
                        </div>
                      ))}
                    </CardContent>
                  </Card>
                </Tilt>

                {result.security && (
                  <Tilt>
                    <Card className={cn(
                      "glass-card premium-border transition-all duration-500",
                      !result.security.isSecure ? "border-red-500/20 shadow-[0_0_30px_-12px_rgba(239,68,68,0.2)]" : "border-emerald-500/20 shadow-[0_0_30px_-12px_rgba(16,185,129,0.2)]"
                    )}>
                      <CardHeader className="flex flex-row items-center justify-between">
                        <CardTitle className="text-foreground/60 text-xs uppercase tracking-widest font-mono">Security Audit</CardTitle>
                        {result.security.isSecure ? (
                          <ShieldBadge score={result.security.securityScore} />
                        ) : (
                          <ShieldAlert className="h-4 w-4 text-red-500 animate-pulse" />
                        )}
                      </CardHeader>
                      <CardContent className="space-y-4">
                        <div className="flex justify-between items-end">
                          <span className="text-3xl font-normal text-foreground">{result.security.securityScore}<span className="text-xs text-foreground/60 ml-1">/100</span></span>
                          <span className={cn(
                            "text-[10px] uppercase tracking-tighter font-bold px-2 py-0.5 rounded-full",
                            result.security.isSecure ? "bg-emerald-500/10 text-emerald-500" : "bg-red-500/10 text-red-500"
                          )}>
                            {result.security.isSecure ? "No patterns found" : "Review flags"}
                          </span>
                        </div>
                        <Progress 
                          value={result.security.securityScore} 
                          className={cn(
                            "h-1",
                            result.security.isSecure ? "bg-emerald-500/10" : "bg-red-500/10"
                          )}
                        />
                        {result.security.warnings.length > 0 && (
                          <div className="space-y-2 pt-2">
                            {result.security.warnings.map((warning, i) => (
                              <div key={i} className="flex items-center gap-2 text-[10px] text-red-400/80 font-mono">
                                <AlertTriangle className="h-3 w-3" />
                                {warning}
                              </div>
                            ))}
                          </div>
                        )}
                      </CardContent>
                    </Card>
                  </Tilt>
                )}
              </div>

              {/* Right Column: Feedback */}
              <div className="lg:col-span-2 space-y-8">
                {(result.spellingEdits.length > 0 || result.spellingSuggestions.length > 0) && (
                  <Card className="glass-card premium-border">
                    <CardHeader>
                      <CardTitle className="text-base">Spelling</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3 text-sm">
                      {result.spellingEdits.length > 0 && (
                        <div>
                          <p className="mb-1 text-muted-foreground">Corrections in the rewrite</p>
                          <ul className="space-y-1">
                            {result.spellingEdits.map(({ original, replacement }) => (
                              <li key={original}><s>{original}</s> <span aria-hidden="true">→</span> <strong>{replacement}</strong></li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {result.spellingSuggestions.length > 0 && (
                        <div>
                          <p className="mb-1 text-muted-foreground">Possible typos to review</p>
                          <ul className="space-y-1">
                            {result.spellingSuggestions.map(({ original, replacement }) => (
                              <li key={original}>{original} <span aria-hidden="true">→</span> {replacement}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <Card className="glass-card border-red-500/20 premium-border">
                    <CardHeader className="flex flex-row items-center gap-2">
                      <ShieldAlert className="h-4 w-4 text-red-400" />
                      <CardTitle className="text-red-400 text-xs uppercase tracking-widest font-mono">Details to add</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <ul className="space-y-3">
                        {result.missingElements.length === 0 && <li className="text-sm text-muted-foreground">No required details flagged for this task.</li>}
                        {result.missingElements.map((item, i) => (
                          <li key={i} className="text-foreground/70 text-sm flex items-start gap-2">
                            <span className="text-red-500/50 mt-1">•</span>
                            {item}
                          </li>
                        ))}
                      </ul>
                    </CardContent>
                  </Card>

                  <Card className="glass-card border-emerald-500/20 premium-border">
                    <CardHeader className="flex flex-row items-center gap-2">
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                      <CardTitle className="text-emerald-400 text-xs uppercase tracking-widest font-mono">What to improve</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <ul className="space-y-3">
                        {result.feedback.map((item, i) => (
                          <li key={i} className="text-foreground/70 text-sm flex items-start gap-2">
                            <span className="text-emerald-500/50 mt-1">•</span>
                            {item}
                          </li>
                        ))}
                      </ul>
                    </CardContent>
                  </Card>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Optimized Prompt */}
        <AnimatePresence>
          {activeTab === 'audit' && result && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-6">
              {!optimizedResult ? (
                <Button onClick={handleOptimize} disabled={busy} className="rounded-full px-6 py-5">
                  <Wand2 className="h-4 w-4" /> Get Optimized Prompt
                </Button>
              ) : optimizedResult.optimizedPrompt === audit?.draft ? (
                <p role="status" className="text-sm text-muted-foreground">No rewrite suggested. You can use the original prompt.</p>
              ) : (
            <div className="space-y-8">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                {/* Original Prompt */}
                <Card className="glass-card premium-border relative overflow-hidden">
                  <CardHeader className="border-b border-foreground/5 bg-foreground/[0.01]">
                    <CardTitle className="text-foreground/65 text-xs uppercase tracking-widest font-mono">Original Prompt</CardTitle>
                  </CardHeader>
                  <CardContent className="pt-6">
                    <ScrollArea className="h-[250px] w-full rounded-xl border border-foreground/5 bg-background/20 p-6">
                      <p className="text-foreground/60 leading-relaxed font-mono text-xs whitespace-pre-wrap">
                        {audit?.draft}
                      </p>
                    </ScrollArea>
                  </CardContent>
                </Card>

                {/* Enhanced Prompt */}
                <Card className="glass-card premium-border relative overflow-hidden group">
                  <div className="absolute top-0 left-0 w-1.5 h-full bg-primary rich-glow" />
                  <CardHeader className="flex flex-row items-center justify-between border-b border-foreground/5 bg-foreground/[0.01]">
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-5 w-5 text-primary" />
                      <CardTitle className="text-foreground text-xl font-normal tracking-tight">Optimized Prompt</CardTitle>
                    </div>
                    <Button 
                      variant="ghost" 
                      size="icon" 
                      className="text-foreground/65 hover:text-primary hover:bg-primary/10 transition-colors"
                      onClick={() => copyToClipboard(optimizedResult.optimizedPrompt)}
                    >
                      <Copy className="h-4 w-4" />
                    </Button>
                  </CardHeader>
                  <CardContent className="pt-6">
                    <ScrollArea className="h-[250px] w-full rounded-xl border border-foreground/10 bg-background/40 p-6 backdrop-blur-md">
                      <p className="text-foreground/90 leading-relaxed font-mono text-sm whitespace-pre-wrap selection:bg-primary/30">
                        {optimizedResult.optimizedPrompt}
                      </p>
                    </ScrollArea>
                  </CardContent>
                </Card>
              </div>

              {/* What changed */}
              <Card className="glass-card premium-border overflow-hidden">
                <CardHeader className="bg-primary/5 border-b border-primary/10">
                  <div className="flex items-center gap-2">
                    <Zap className="h-4 w-4 text-primary" />
                    <CardTitle className="text-primary text-xs uppercase tracking-widest font-mono">What changed</CardTitle>
                  </div>
                </CardHeader>
                <CardContent className="p-6">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                    {optimizedResult.logicBreakdown.length === 0 && (
                      <p className="text-sm text-muted-foreground">No change suggested for this draft.</p>
                    )}
                    {optimizedResult.logicBreakdown.map((point, i) => (
                      <div key={i} className="flex items-start gap-3">
                        <div className="mt-1 w-1.5 h-1.5 rounded-full bg-primary rich-glow shrink-0" />
                        <p className="text-sm text-foreground/70 font-normal leading-relaxed">
                          {point}
                        </p>
                      </div>
                    ))}
                  </div>
                  <div className="mt-8 flex justify-end">
                    <Button 
                      variant="outline" 
                      className="border-foreground/10 text-foreground/60 hover:bg-foreground/5 hover:text-foreground rounded-full px-6"
                      onClick={() => setPrompt(optimizedResult.optimizedPrompt)}
                    >
                      <RefreshCw className="mr-2 h-4 w-4" />
                      Use as Base
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>

        {/* Recipe Library Section */}
        <motion.div
          initial={{ opacity: 0 }}
          whileInView={{ opacity: 1 }}
          viewport={{ once: true }}
          className="pt-24 space-y-8"
        >
          <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <BookOpen className="h-5 w-5 text-primary" />
                  <h3 className="text-2xl font-normal tracking-tight text-foreground">Recipe Library</h3>
                </div>
                <span className="text-[10px] uppercase tracking-widest text-foreground/50 font-mono">Select a framework to apply</span>
              </div>
              
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {PROMPT_RECIPES.map((recipe) => (
                  <button
                    key={recipe.id}
                    onClick={() => {
                      setPrompt(recipe.template(prompt || '[Your Task]'));
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="glass-card premium-border p-6 text-left group hover:rich-glow transition-all duration-300 hover:scale-[1.02] active:scale-[0.98]"
                  >
                    <div className="flex items-center gap-3 mb-4">
                      <div className="p-3 rounded-xl bg-primary/10 text-primary group-hover:bg-primary group-hover:text-primary-foreground transition-all duration-300">
                        {recipe.icon}
                      </div>
                      <span className="font-medium text-lg text-foreground/90">{recipe.name}</span>
                    </div>
                    <p className="text-sm text-foreground/65 leading-relaxed font-normal">
                      {recipe.description}
                    </p>
                  </button>
                ))}
              </div>
            </motion.div>

        {/* Engineering Showcase Section */}
        <motion.div
          id="engineering-showcase"
          initial={{ opacity: 0 }}
          whileInView={{ opacity: 1 }}
          viewport={{ once: true }}
          className="pt-24 space-y-16"
        >
          <div className="text-center space-y-4">
                <Badge variant="outline" className="px-4 py-1 border-primary/20 text-primary/60 font-mono tracking-widest uppercase text-[10px] backdrop-blur-md bg-primary/5">
                  Behind the Code
                </Badge>
                <h2 className="text-4xl md:text-6xl font-normal tracking-tight text-foreground">
                  Crafted with <span className="italic font-serif">Surgical Precision</span>
                </h2>
                <p className="text-foreground/65 max-w-xl mx-auto text-sm font-normal">
                  Our philosophy centers on the intersection of advanced heuristics and ethical AI engineering.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
                {[
                  {
                    icon: <Code2 className="h-6 w-6" />,
                    title: "Top-Tier Engineering",
                    description: "Built by elite developers using a modern stack (React 19, Vite, Tailwind 4) to edit prompts directly in your browser."
                  },
                  {
                    icon: <Cpu className="h-6 w-6" />,
                    title: "Neural Heuristics",
                    description: "The audit checks the task, context, constraints, role, and requested output."
                  },
                  {
                    icon: <Layers className="h-6 w-6" />,
                    title: "Ethical Alignment",
                    description: "Every optimization is designed to be unbiased, transparent, and aligned with the highest standards of AI safety and clarity."
                  }
                ].map((item, i) => (
                  <Card key={i} className="glass-card premium-border group hover:rich-glow transition-all duration-500">
                    <CardHeader className="space-y-4">
                      <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center text-primary group-hover:scale-110 transition-transform">
                        {item.icon}
                      </div>
                      <CardTitle className="text-lg font-normal tracking-tight">{item.title}</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <p className="text-foreground/65 text-sm leading-relaxed font-normal">
                        {item.description}
                      </p>
                    </CardContent>
                  </Card>
                ))}
              </div>

              <Card className="glass-card premium-border overflow-hidden relative group">
                <div className="absolute inset-0 bg-gradient-to-r from-primary/5 via-transparent to-primary/5 opacity-0 group-hover:opacity-100 transition-opacity" />
                <CardContent className="p-12 flex flex-col md:flex-row items-center gap-12">
                  <div className="flex-1 space-y-6">
                    <h3 className="text-3xl font-normal tracking-tight">The Pursuit of <span className="text-primary">Fairness</span></h3>
                    <p className="text-foreground/70 leading-relaxed font-normal">
                      We believe that AI should be accessible and understandable. By breaking down prompts into transparent criteria, we empower users to see exactly how their commands are interpreted, ensuring a fair and predictable outcome every time.
                    </p>
                    <div className="flex gap-4">
                      <div className="flex items-center gap-2 text-[10px] uppercase tracking-widest text-primary font-mono">
                        <Zap className="h-3 w-3" />
                        High Performance
                      </div>
                      <div className="flex items-center gap-2 text-[10px] uppercase tracking-widest text-primary font-mono">
                        <ShieldAlert className="h-3 w-3" />
                        Security First
                      </div>
                    </div>
                  </div>
                  <div className="w-full md:w-1/3 aspect-square rounded-2xl bg-foreground/5 border border-foreground/10 flex items-center justify-center relative overflow-hidden">
                    <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,_var(--primary)_0%,_transparent_70%)] opacity-10 animate-pulse" />
                    <Code2 className="h-24 w-24 text-foreground/10 rotate-12" />
                  </div>
                </CardContent>
              </Card>

              <div className="flex justify-center pt-8">
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-foreground/50 hover:text-primary transition-colors font-mono text-[10px] uppercase tracking-widest"
                  onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
                >
                  Back to Top
                </Button>
              </div>
            </motion.div>

        {/* Footer */}
        <footer className="pt-12 border-t border-foreground/5 text-center">
          <Terms />
          <p className="text-foreground/50 text-[10px] uppercase tracking-[0.3em] font-mono">
            Promptraitz © 2026 • Engineered for Excellence
          </p>
        </footer>
      </div>
    </div>
  </TooltipProvider>
  );
}
