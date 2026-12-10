/// <reference types="vite/client" />
import nspell from 'nspell';
import aff from '../../node_modules/dictionary-en/index.aff?raw';
import dic from '../../node_modules/dictionary-en/index.dic?raw';
import type { ProofreadResult, SpellingEdit } from './proofread';

const dictionary = nspell(aff, dic);
const protectedText = /```[\s\S]*?(?:```|$)|`[^`\n]+`|"[^"\n]+"|“[^”\n]+”|\[[^\]\n]+\]|(?:https?:\/\/|www\.)\S+|[#@][\w.-]+|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b[\w-]+(?:[._/-][\w-]+)+\b|\b[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)?\b/gu;

function isSingleEdit(word: string, replacement: string): boolean {
  const a = word.toLowerCase();
  const b = replacement.toLowerCase();
  if (Math.abs(a.length - b.length) > 1) return false;
  if (a === b) return true;
  const difference = [...a].findIndex((char, index) => char !== b[index]);
  if (difference === -1) return true; // The shared prefix is followed by a single extra letter.
  const suffixA = a.slice(difference);
  const suffixB = b.slice(difference);
  if (a.length < b.length) return suffixA === suffixB.slice(1);
  if (a.length > b.length) return suffixA.slice(1) === suffixB;
  return suffixA.slice(1) === suffixB.slice(1)
    || (suffixA[0] === suffixB[1] && suffixA[1] === suffixB[0] && suffixA.slice(2) === suffixB.slice(2));
}

function proofread(draft: string): ProofreadResult {
  const edits: SpellingEdit[] = [];
  const suggestions: SpellingEdit[] = [];
  const deadline = performance.now() + 240;
  let checkedUnknown = 0;
  const text = draft.slice(0, 6000).replace(protectedText, (word: string, offset: number) => {
    if (edits.length + suggestions.length >= 12 || checkedUnknown >= 18 || performance.now() >= deadline
        || !/^[a-z]{3,24}$/.test(word) || dictionary.correct(word)) return word;

    checkedUnknown++;
    // Preserve British spelling and unknown terminology unless there is a clear correction.
    if (/(?:our|ise|isation|re|ogue|lling|lled)s?$/.test(word)) return word;
    const choices = dictionary.suggest(word).filter(choice => /^[a-z]+$/i.test(choice) && choice.length >= 3);
    const preceding = draft.slice(Math.max(0, offset - 75), offset);
    const following = draft.slice(offset + word.length, offset + word.length + 16);
    const photoContext = /\b(?:find|show|look(?:ing)? for|search for|locate)\b[^.\n]*\b(?:a|the|some)\s+$/i.test(preceding)
      && /^\s+of\b/i.test(following);
    const photo = photoContext && /^ph[otpa]{2,5}$/.test(word)
      ? choices.find(choice => /^(?:photo|photos)$/.test(choice))
      : undefined;
    const unambiguous = choices.length === 1 && isSingleEdit(word, choices[0]);
    const replacement = photo ?? (unambiguous ? choices[0] : undefined);
    if (replacement) {
      if (!edits.some(edit => edit.original === word)) edits.push({ original: word, replacement });
      return replacement;
    }

    if (choices[0] && !suggestions.some(edit => edit.original === word)) {
      suggestions.push({ original: word, replacement: choices[0] });
    }
    return word;
  });
  return { text: text + draft.slice(6000), edits, suggestions };
}

self.onmessage = ({ data }: MessageEvent<{ id: number; draft: string }>) => {
  self.postMessage({ id: data.id, result: proofread(data.draft) });
};
