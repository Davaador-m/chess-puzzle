// Single entry point for the vendored UI library.
import { h } from '../vendor/preact/preact.mjs';
import htm from '../vendor/preact/htm.mjs';

export { render, Fragment } from '../vendor/preact/preact.mjs';
export { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from '../vendor/preact/hooks.mjs';
export { signal, computed, effect, batch, untracked, useSignal, useComputed, useSignalEffect } from '../vendor/preact/signals.mjs';
export const html = htm.bind(h);
