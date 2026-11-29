/** Virtual keyboard types, shared with xlab-bash's Dev Keyboard. */

export interface QuickBarItem {
  id: string;
  label: string;
  sequence: string;
  category?: 'combo' | 'symbol';
}

export type KeyKind =
  | 'char'
  | 'modifier'
  | 'fn_toggle'
  | 'special'
  | 'space'
  | 'custom'
  | 'spacer'; // empty gap (half-key indent on the asdf row)

export type ModifierType = 'ctrl' | 'alt' | 'shift';

export interface KeyDef {
  id: string;
  label: string;
  shiftLabel?: string;
  fnLabel?: string;
  fnSequence?: string;
  code: string;
  kind: KeyKind;
  modifier?: ModifierType;
  sequence?: string;
  width?: number; // relative flex weight, default 1
  repeatable?: boolean;
}

export interface KeyboardRow {
  id: string;
  scrollable?: boolean;
  keys: KeyDef[];
}

export interface KeyboardLayoutData {
  rows: KeyboardRow[];
}

/** dev = built-in keyboard (no Android keyboard), native = phone keyboard, hidden = none. */
export type KeyboardMode = 'dev' | 'native' | 'hidden';
