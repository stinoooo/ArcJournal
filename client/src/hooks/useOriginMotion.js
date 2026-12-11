import { useCallback, useLayoutEffect, useRef } from 'react';
import { enter } from '@/lib/origin-motion';

/**
 * Callback ref that plays the origin-aware opening when the element mounts and
 * the closing (on an inert copy) when it unmounts. Put it on the surface panel;
 * mark the outermost node that unmounts with `data-origin-root` and the dim
 * layer with `data-origin-backdrop`.
 * @param {import('@/lib/origin-motion').MotionKind} [kind]
 * @param {import('@/lib/origin-motion').Options} [opts]
 */
export function useOriginMotion(kind = 'dialog', opts) {
  /** @type {import('react').MutableRefObject<{ el: HTMLElement, leave: Function, undo?: () => void } | null>} */
  const live = useRef(null);
  const optsRef = useRef(opts);
  optsRef.current = opts;
  return useCallback(
    (el) => {
      const cur = live.current;
      if (el) {
        if (cur?.el === el) {
          // StrictMode (development) can detach and re-attach the same node at once:
          // the opening goes on and the closing copy goes.
          cur.undo?.();
          cur.undo = undefined;
          return;
        }
        live.current = { el, leave: enter(el, kind, optsRef.current) };
      } else if (cur && !cur.undo) {
        cur.undo = cur.leave() ?? (() => {});
      }
    },
    [kind],
  );
}

/** For useSwapMotion: content later in the order (tab, step) comes from the right. */
export const byOrder = (prev, next) => (next > prev ? 'right' : 'left');

/**
 * Ref for a container whose content is replaced: plays a 'swap' each time `key`
 * changes. Same motion as remounting with `key`, but the node stays, so focus
 * and editor state inside it are untouched.
 * @param {unknown} key
 * @param {import('@/lib/origin-motion').Edge | ((prev: any, next: any) => import('@/lib/origin-motion').Edge)} [from]
 */
export function useSwapMotion(key, from = 'left') {
  const ref = useRef(null);
  const prev = useRef(key);
  const fromRef = useRef(from);
  fromRef.current = from;
  useLayoutEffect(() => {
    if (Object.is(prev.current, key)) return;
    const f = fromRef.current;
    const dir = typeof f === 'function' ? f(prev.current, key) : f;
    prev.current = key;
    if (ref.current) enter(ref.current, 'swap', { from: dir });
  }, [key]);
  return ref;
}
