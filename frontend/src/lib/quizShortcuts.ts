export type QuizShortcutAction =
  | { type: 'prev' }
  | { type: 'next' }
  | { type: 'opt'; index: number }
  | { type: 'flag' }
  | { type: 'retry' }
  | { type: 'unanswered' }
  | { type: 'map' }
  | { type: 'escape' }
  | { type: 'submitOrNext'; key: 'Enter' | ' ' };

export interface QuizShortcutOptions {
  /** Called whenever a resolved shortcut action should execute. */
  onAction: (action: QuizShortcutAction, meta: { isInteractiveTarget: boolean; repeat: boolean }) => void;
  /** Return false to suppress shortcuts (e.g. command palette open or exam finished). */
  isEnabled?: () => boolean;
  /** Injectable clock/timer hooks for deterministic unit testing. */
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (id: ReturnType<typeof setTimeout>) => void;
}

export interface QuizShortcutEventLike {
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  target: EventTarget | null;
  getModifierState?: (keyArg: string) => boolean;
  preventDefault: () => void;
}

export const IME_BURST_IDLE_MS = 25;
export const IME_DUP_GUARD_MS = 35;
export const SWALLOWED_KEYUP_WINDOW_MS = 600;
export const CLIPBOARD_PASTE_WINDOW_MS = 80;

const MODIFIER_CODES = new Set([
  'ShiftLeft',
  'ShiftRight',
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'MetaLeft',
  'MetaRight',
  'CapsLock',
  'NumLock',
  'ScrollLock',
]);

const CODE_TO_ACTION: Record<string, QuizShortcutAction> = {
  ArrowLeft: { type: 'prev' },
  ArrowRight: { type: 'next' },
  KeyQ: { type: 'prev' },
  KeyE: { type: 'next' },
  KeyR: { type: 'retry' },
  KeyF: { type: 'flag' },
  KeyT: { type: 'unanswered' },
  KeyM: { type: 'map' },
  KeyG: { type: 'map' },
  Digit1: { type: 'opt', index: 0 },
  Digit2: { type: 'opt', index: 1 },
  Digit3: { type: 'opt', index: 2 },
  Digit4: { type: 'opt', index: 3 },
  Digit5: { type: 'opt', index: 4 },
  KeyA: { type: 'opt', index: 0 },
  KeyB: { type: 'opt', index: 1 },
  KeyC: { type: 'opt', index: 2 },
  KeyD: { type: 'opt', index: 3 },
};

const NUMPAD_CODE_TO_INDEX: Record<string, number> = {
  Numpad1: 0,
  Numpad2: 1,
  Numpad3: 2,
  Numpad4: 3,
  Numpad5: 4,
};

const KEY_TO_ACTION: Record<string, QuizShortcutAction> = {
  arrowleft: { type: 'prev' },
  arrowright: { type: 'next' },
  q: { type: 'prev' },
  e: { type: 'next' },
  r: { type: 'retry' },
  f: { type: 'flag' },
  t: { type: 'unanswered' },
  m: { type: 'map' },
  g: { type: 'map' },
  '1': { type: 'opt', index: 0 },
  '2': { type: 'opt', index: 1 },
  '3': { type: 'opt', index: 2 },
  '4': { type: 'opt', index: 3 },
  '5': { type: 'opt', index: 4 },
  a: { type: 'opt', index: 0 },
  b: { type: 'opt', index: 1 },
  c: { type: 'opt', index: 2 },
  d: { type: 'opt', index: 3 },
};

// NFD standalone combining marks emitted by some IMEs instead of precomposed NFC characters.
const COMBINING_DIACRITIC_RE = /^[\u0300\u0301\u0302\u0303\u0306\u0309\u031B\u0323]$/;

// Composed Vietnamese letters whose Unicode glyph is ambiguous between Telex and VNI:
// - huyền (F flag / 2 B), hỏi (R retry / 3 C), sắc (S none / 1 A),
// - ngã (X none / 4 D), nặng (J none / 5 E), mũ (A,E / 6 none), đ (D / 9 none).
const AMBIGUOUS_COMPOSED_CHARS = new Set([
  'à', 'ầ', 'ằ', 'è', 'ề', 'ì', 'ò', 'ồ', 'ờ', 'ù', 'ừ', 'ỳ',
  'ả', 'ẩ', 'ẳ', 'ẻ', 'ể', 'ỉ', 'ỏ', 'ổ', 'ở', 'ủ', 'ử', 'ỷ',
  'á', 'ấ', 'ắ', 'é', 'ế', 'í', 'ó', 'ố', 'ớ', 'ú', 'ứ', 'ý',
  'ã', 'ẫ', 'ẵ', 'ẽ', 'ễ', 'ĩ', 'õ', 'ỗ', 'ỡ', 'ũ', 'ữ', 'ỹ',
  'ạ', 'ậ', 'ặ', 'ẹ', 'ệ', 'ị', 'ọ', 'ộ', 'ợ', 'ụ', 'ự', 'ỵ',
  'â', 'ê', 'ô', 'đ',
]);

export function isComposedVietnameseDiacritic(key: string): boolean {
  if (!key) return false;
  if (COMBINING_DIACRITIC_RE.test(key)) return true;
  const norm = key.normalize('NFC').toLowerCase();
  if (AMBIGUOUS_COMPOSED_CHARS.has(norm)) return true;
  // Also catch multi-codepoint strings containing a combining mark.
  for (const ch of key) {
    if (COMBINING_DIACRITIC_RE.test(ch)) return true;
  }
  return false;
}

export function resolveActionFromCode(code: string, numLock: boolean): QuizShortcutAction | null {
  if (!code) return null;
  if (Object.prototype.hasOwnProperty.call(NUMPAD_CODE_TO_INDEX, code)) {
    if (!numLock) return null;
    return { type: 'opt', index: NUMPAD_CODE_TO_INDEX[code] };
  }
  if (Object.prototype.hasOwnProperty.call(CODE_TO_ACTION, code)) {
    return CODE_TO_ACTION[code];
  }
  return null;
}

export function resolveActionFromKey(key: string): QuizShortcutAction | null {
  if (!key) return null;
  const norm = key.normalize('NFC').toLowerCase();
  if (Object.prototype.hasOwnProperty.call(KEY_TO_ACTION, norm)) {
    return KEY_TO_ACTION[norm];
  }
  return null;
}

function actionSignature(action: QuizShortcutAction): string {
  return action.type === 'opt' ? `opt:${action.index}` : action.type;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as {
    tagName?: string;
    isContentEditable?: boolean;
    closest?: (sel: string) => unknown;
  };
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  if (typeof el.closest === 'function' && el.closest('[contenteditable="true"]')) return true;
  return false;
}

function isInteractiveElement(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: string; closest?: (sel: string) => unknown };
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  if (tag === 'BUTTON' || tag === 'A') return true;
  if (typeof el.closest === 'function' && (el.closest('button') || el.closest('a[href]'))) {
    return true;
  }
  return false;
}

function getNumLock(e: QuizShortcutEventLike): boolean {
  return typeof e.getModifierState === 'function' ? e.getModifierState('NumLock') : true;
}

function isNavAction(action: QuizShortcutAction): boolean {
  return action.type === 'prev' || action.type === 'next';
}

interface BurstEntry {
  key: string;
  code: string;
  numLock: boolean;
  isInteractiveTarget: boolean;
}

export interface QuizShortcutController {
  handleKeyDown: (e: QuizShortcutEventLike) => void;
  handleKeyUp: (e: QuizShortcutEventLike) => void;
  reset: () => void;
}

export function createQuizShortcutController(
  options: QuizShortcutOptions
): QuizShortcutController {
  const now = options.now ?? (() => performance.now());
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((id) => clearTimeout(id));
  const isEnabled = options.isEnabled ?? (() => true);

  let burstTimer: ReturnType<typeof setTimeout> | null = null;
  let burstBackspaces = 0;
  let burstEntries: BurstEntry[] = [];
  let burstEntryCodes = new Set<string>();
  let pendingSwallowedKeyupAt = -Infinity;
  let clipboardPasteExpectedUntil = -Infinity;
  let swallowedKeyupCandidate: {
    action: QuizShortcutAction | null;
    at: number;
    isInteractiveTarget: boolean;
  } | null = null;
  let lastActionSig = '';
  let lastActionAt = -Infinity;
  // Track non-swallowed physical keys currently held so finger rollover
  // (e.g. pressing F/2 while E from the previous tap is still releasing)
  // never steals a pending swallowed keyup event.
  let normalHeldCodes = new Set<string>();

  const clearBurstState = () => {
    if (burstTimer !== null) {
      clearTimer(burstTimer);
      burstTimer = null;
    }
    burstBackspaces = 0;
    burstEntries = [];
    burstEntryCodes = new Set<string>();
  };

  const reset = () => {
    clearBurstState();
    pendingSwallowedKeyupAt = -Infinity;
    clipboardPasteExpectedUntil = -Infinity;
    swallowedKeyupCandidate = null;
    lastActionSig = '';
    lastActionAt = -Infinity;
    normalHeldCodes = new Set<string>();
  };

  const emitAction = (
    action: QuizShortcutAction,
    isInteractiveTarget: boolean,
    repeat: boolean,
    bypassDupGuard = false
  ) => {
    if (repeat && !isNavAction(action)) return;
    const ts = now();
    const sig = actionSignature(action);
    if (!repeat && !bypassDupGuard && sig === lastActionSig && ts - lastActionAt <= IME_DUP_GUARD_MS) {
      return;
    }
    lastActionSig = sig;
    lastActionAt = ts;
    options.onAction(action, { isInteractiveTarget, repeat });
  };

  const resolveBurstAction = (
    backspaces: number,
    entries: BurstEntry[],
    keyupCandidate: typeof swallowedKeyupCandidate
  ): { action: QuizShortcutAction; isInteractiveTarget: boolean } | 'WAIT_KEYUP' | 'CONSUME' => {
    const last = entries[entries.length - 1];
    const fallbackInteractive = last?.isInteractiveTarget ?? false;

    // 1. Restoration burst (e.g. BS + e + e, BS + è + 2, BS + e + f):
    // UniKey restores the buffered letter and appends the newly pressed key last.
    if (entries.length > backspaces && last) {
      const restored = resolveActionFromCode(last.code, last.numLock) ?? resolveActionFromKey(last.key);
      if (restored) {
        return { action: restored, isInteractiveTarget: fallbackInteractive };
      }
      return 'WAIT_KEYUP';
    }

    // 2. Composed diacritic (e.g. BS + ê, BS + è, BS + ẻ, BS + ệ, BS + đ):
    // Never guess Telex vs VNI from Unicode alone — arbitrate strictly via physical keyup.code.
    if (entries.some((en) => isComposedVietnameseDiacritic(en.key))) {
      if (keyupCandidate && now() - keyupCandidate.at <= SWALLOWED_KEYUP_WINDOW_MS) {
        if (keyupCandidate.action) {
          return {
            action: keyupCandidate.action,
            isInteractiveTarget: keyupCandidate.isInteractiveTarget,
          };
        }
        // Keyup already proved the pressed key is NOT a shortcut (e.g. VNI 6 -> ê, Telex s -> é).
        return 'CONSUME';
      }
      return 'WAIT_KEYUP';
    }

    // 3. Remaining burst cases (plain Unicode or empty entries from clipboard paste BS + Ctrl+V).
    if (last) {
      const resolved = resolveActionFromCode(last.code, last.numLock) ?? resolveActionFromKey(last.key);
      if (resolved) {
        return { action: resolved, isInteractiveTarget: fallbackInteractive };
      }
    }
    if (keyupCandidate && now() - keyupCandidate.at <= SWALLOWED_KEYUP_WINDOW_MS) {
      if (keyupCandidate.action) {
        return {
          action: keyupCandidate.action,
          isInteractiveTarget: keyupCandidate.isInteractiveTarget,
        };
      }
      return 'CONSUME';
    }
    return 'WAIT_KEYUP';
  };

  const flushImeBurst = () => {
    const backspaces = burstBackspaces;
    const entries = burstEntries;
    const keyupCandidate = swallowedKeyupCandidate;
    clearBurstState();
    swallowedKeyupCandidate = null;

    if (backspaces === 0 && entries.length === 0) return;

    const outcome = resolveBurstAction(backspaces, entries, keyupCandidate);
    if (outcome === 'WAIT_KEYUP') {
      if (!keyupCandidate) {
        pendingSwallowedKeyupAt = now();
      }
      return;
    }

    pendingSwallowedKeyupAt = -Infinity;
    clipboardPasteExpectedUntil = -Infinity;
    if (outcome === 'CONSUME') return;
    emitAction(outcome.action, outcome.isInteractiveTarget, false);
  };

  const scheduleFlush = () => {
    if (burstTimer !== null) clearTimer(burstTimer);
    burstTimer = setTimer(flushImeBurst, IME_BURST_IDLE_MS);
  };

  const handleKeyDown = (e: QuizShortcutEventLike) => {
    if (!isEnabled() || isEditableTarget(e.target)) {
      reset();
      return;
    }

    const ts = now();

    // Ignore bare modifier keys so Shift/Ctrl/Alt don't pollute bursts or clear clipboard wait.
    if (MODIFIER_CODES.has(e.code)) {
      return;
    }

    // Handle modifier chords: preserve pending keyup ONLY for BS + Ctrl+V clipboard mode.
    if (e.ctrlKey || e.metaKey || e.altKey) {
      const isPasteAfterBs =
        e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        (e.key.toLowerCase() === 'v' || e.code === 'KeyV') &&
        (burstTimer !== null || ts <= clipboardPasteExpectedUntil);
      if (!isPasteAfterBs) {
        reset();
      }
      return;
    }

    if (e.key === 'Escape' || e.code === 'Escape') {
      reset();
      emitAction({ type: 'escape' }, isInteractiveElement(e.target), false, true);
      return;
    }

    // Arrow keys bypass IME burst buffering and flush any previous burst first.
    if (e.code === 'ArrowLeft' || e.code === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (burstTimer !== null) {
        flushImeBurst();
      }
      pendingSwallowedKeyupAt = -Infinity;
      clipboardPasteExpectedUntil = -Infinity;
      swallowedKeyupCandidate = null;
      const action: QuizShortcutAction =
        e.code === 'ArrowLeft' || e.key === 'ArrowLeft' ? { type: 'prev' } : { type: 'next' };
      e.preventDefault();
      emitAction(action, isInteractiveElement(e.target), Boolean(e.repeat));
      return;
    }

    // Start or extend a UniKey/EVKey Backspace burst outside text inputs.
    if (e.code === 'Backspace' || e.key === 'Backspace') {
      e.preventDefault();
      burstBackspaces += 1;
      clipboardPasteExpectedUntil = ts + CLIPBOARD_PASTE_WINDOW_MS;
      scheduleFlush();
      return;
    }

    // Any character/key arriving while a Backspace burst is open belongs to the IME replacement sequence.
    if (burstTimer !== null) {
      if (e.code) burstEntryCodes.add(e.code);
      burstEntries.push({
        key: e.key,
        code: e.code,
        numLock: getNumLock(e),
        isInteractiveTarget: isInteractiveElement(e.target),
      });
      scheduleFlush();
      return;
    }

    // Ignore Enter / Space when focused on interactive elements (let native button/link click fire).
    if (e.key === 'Enter' || e.key === ' ') {
      const interactive = isInteractiveElement(e.target);
      if (!interactive) {
        pendingSwallowedKeyupAt = -Infinity;
        swallowedKeyupCandidate = null;
        emitAction(
          { type: 'submitOrNext', key: e.key },
          false,
          Boolean(e.repeat),
          true
        );
      }
      return;
    }

    // Guard: if a standalone composed diacritic or NFD mark arrives without a preceding BS,
    // wait for physical keyup rather than guessing Telex vs VNI.
    if (isComposedVietnameseDiacritic(e.key) && !e.code) {
      pendingSwallowedKeyupAt = ts;
      return;
    }

    // Prefer physical e.code so Windows TSF ('Process' / keyCode 229 / isComposing) still works cleanly.
    const numLock = getNumLock(e);
    const action = resolveActionFromCode(e.code, numLock) ?? (
      e.key !== 'Process' && e.key !== 'Unidentified' && !isComposedVietnameseDiacritic(e.key)
        ? resolveActionFromKey(e.key)
        : null
    );
    if (!action) return;

    pendingSwallowedKeyupAt = -Infinity;
    swallowedKeyupCandidate = null;
    if (e.code) normalHeldCodes.add(e.code);
    e.preventDefault();
    emitAction(action, isInteractiveElement(e.target), Boolean(e.repeat));
  };

  const handleKeyUp = (e: QuizShortcutEventLike) => {
    if (!isEnabled() || isEditableTarget(e.target)) return;
    if (MODIFIER_CODES.has(e.code) || e.code === 'Backspace' || e.key === 'Backspace') return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (!e.code) return;

    // Rollover guard: if this key had a normal non-swallowed keydown, consume its release and ignore.
    if (normalHeldCodes.has(e.code)) {
      normalHeldCodes.delete(e.code);
      return;
    }

    // Ignore synthetic keyups whose physical code was synthesized inside the active BS burst.
    if (burstTimer !== null && burstEntryCodes.has(e.code)) return;

    const ts = now();
    const numLock = getNumLock(e);
    const action = resolveActionFromCode(e.code, numLock);
    const interactive = isInteractiveElement(e.target);

    // If a BS burst is still collecting, stash the physical keyup for flushImeBurst to arbitrate.
    if (burstTimer !== null) {
      swallowedKeyupCandidate = { action, at: ts, isInteractiveTarget: interactive };
      return;
    }

    // If a flushed burst explicitly asked to wait for the real physical keyup, consume it once.
    if (ts - pendingSwallowedKeyupAt <= SWALLOWED_KEYUP_WINDOW_MS) {
      pendingSwallowedKeyupAt = -Infinity;
      clipboardPasteExpectedUntil = -Infinity;
      swallowedKeyupCandidate = null;
      if (action) {
        emitAction(action, interactive, false);
      }
    }
  };

  return { handleKeyDown, handleKeyUp, reset };
}
