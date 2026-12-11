/**
 * Origin-aware motion: surfaces opened by a user action visibly come from the
 * thing that opened them, and return there on close.
 *
 * Framework-free. One global listener remembers the last activated control;
 * `enter(el, kind)` plays the opening with the Web Animations API and returns a
 * `leave()` that plays the closing on a detached, inert copy of the surface, so
 * the real node unmounts on time and focus, aria and keyboard behaviour are
 * untouched. Only transform and opacity animate.
 *
 * Plain-JS port of the Arcnode website's lib/origin-motion.ts.
 */

/** @typedef {{ x: number, y: number, width: number, height: number }} Rect */
/** @typedef {'top' | 'right' | 'bottom' | 'left'} Edge */
/**
 * dialog: centred modal, command palette (grows from its trigger)
 * popup: menu, select, popover, tooltip (scales from the edge facing its trigger)
 * edge: sheet, drawer, inspector (slides in from its edge)
 * toast: notification (short slide from the edge it lives on)
 * swap: replaced content (12px shift from `from`)
 * match: shared element, e.g. thumbnail to lightbox (exact FLIP)
 * @typedef {'dialog' | 'popup' | 'edge' | 'toast' | 'swap' | 'match'} MotionKind
 */
/** @typedef {{ rect: Rect, el: Element | null, at: number }} OriginRecord */
/**
 * @typedef {object} Options
 * @property {Edge} [edge] Edge for kind 'edge'/'toast'; detected from the resting position when left out.
 * @property {Edge} [from] Direction the new content comes from, for kind 'swap'.
 * @property {Element | Rect | null} [origin] Explicit origin (element or rect), instead of the last activated control.
 * @property {Element | null} [backdrop] Backdrop that fades on its own. Defaults to [data-origin-backdrop] inside [data-origin-root].
 */

export const ORIGIN_TTL_MS = 1500;
export const MIN_START_SCALE = 0.15;
export const MAX_START_SCALE = 0.95;
export const FALLBACK_RISE_PX = 10;
export const SWAP_SHIFT_PX = 12;
export const TOAST_SHIFT_PX = 24;

const EASE_OPEN = 'cubic-bezier(0.2, 0.9, 0.3, 1.04)';
const EASE_SLIDE = 'cubic-bezier(0.2, 0.9, 0.3, 1)';
const EASE_CLOSE = 'cubic-bezier(0.4, 0, 1, 1)';
const OPEN_MS = { dialog: 240, popup: 200, edge: 260, toast: 240, swap: 220, match: 260 };
const CLOSE_MS = { dialog: 160, popup: 140, edge: 180, toast: 160, swap: 0, match: 180 };
const FADE_IN_MS = 110;
const REDUCED_FADE_MS = 90;

// ---------------------------------------------------------------- pure maths

const centre = (r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Translate that puts the resting surface's centre on the origin's centre. @param {Rect} origin @param {Rect} rest */
export function originOffset(origin, rest) {
  const o = centre(origin);
  const r = centre(rest);
  return { x: o.x - r.x, y: o.y - r.y };
}

/** Uniform start scale: roughly the origin's size, clamped so it never vanishes or overshoots. @param {Rect} origin @param {Rect} rest */
export function startScale(origin, rest, min = MIN_START_SCALE, max = MAX_START_SCALE) {
  if (rest.width <= 0 || rest.height <= 0) return max;
  const ratio = Math.sqrt((Math.max(origin.width, 1) * Math.max(origin.height, 1)) / (rest.width * rest.height));
  return clamp(ratio, min, max);
}

/** The recorded origin, or null when there is none or it is older than the TTL. @param {OriginRecord | null} record @param {number} now */
export function freshOrigin(record, now, ttl = ORIGIN_TTL_MS) {
  if (!record) return null;
  const age = now - record.at;
  return age >= 0 && age <= ttl ? record : null;
}

/** Transform origin for an anchored popup: the trigger's centre pulled onto the popup's nearest edge. @param {Rect} trigger @param {Rect} popup */
export function popupTransformOrigin(trigger, popup) {
  const t = centre(trigger);
  const x = clamp(t.x - popup.x, 0, popup.width);
  const y = clamp(t.y - popup.y, 0, popup.height);
  return `${Math.round(x)}px ${Math.round(y)}px`;
}

/**
 * The viewport edge a surface is attached to: close to it and far from the
 * opposite one (a full-width bottom sheet touches left and right too).
 * @param {Rect} rect @param {{ width: number, height: number }} viewport @returns {Edge}
 */
export function attachedEdge(rect, viewport) {
  const left = rect.x;
  const right = viewport.width - (rect.x + rect.width);
  const top = rect.y;
  const bottom = viewport.height - (rect.y + rect.height);
  const scores = [
    ['left', left - right],
    ['right', right - left],
    ['top', top - bottom],
    ['bottom', bottom - top],
  ];
  return scores.reduce((a, b) => (b[1] < a[1] ? b : a))[0];
}

/** Translate that moves a surface `distance` px out past `edge`. @param {Edge} edge @param {number} distance */
export function edgeShift(edge, distance) {
  if (edge === 'left') return { x: -distance, y: 0 };
  if (edge === 'right') return { x: distance, y: 0 };
  if (edge === 'top') return { x: 0, y: -distance };
  return { x: 0, y: distance };
}

// ------------------------------------------------------------ origin tracking

const INTERACTIVE =
  'button, a[href], summary, label, select, input, textarea, [role="button"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], [role="tab"], [role="row"], [role="link"], [role="combobox"], [data-origin], [tabindex]:not([tabindex="-1"])';

/** @type {OriginRecord | null} */
let last = null;
let installed = false;

const toRect = (r) => ({ x: r.x, y: r.y, width: r.width, height: r.height });
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * Remember `target` as the origin of the next surface. Call this from keyboard
 * shortcuts with the on-screen control the shortcut stands for.
 * @param {Element | Rect | null} target
 */
export function rememberOrigin(target) {
  if (!target) return;
  if (typeof Element !== 'undefined' && target instanceof Element) {
    last = { rect: toRect(target.getBoundingClientRect()), el: target, at: now() };
  } else {
    last = { rect: toRect(target), el: null, at: now() };
  }
}

/** Install the global tracker once. Safe to call from every surface. */
export function installOriginTracker(doc = typeof document !== 'undefined' ? document : undefined) {
  if (installed || typeof window === 'undefined' || !doc) return;
  installed = true;
  doc.addEventListener(
    'pointerdown',
    (e) => {
      const t = e.target instanceof Element ? e.target.closest(INTERACTIVE) : null;
      if (t) rememberOrigin(t);
      else rememberOrigin({ x: e.clientX, y: e.clientY, width: 0, height: 0 });
    },
    true,
  );
  doc.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const a = doc.activeElement;
      if (a && a !== doc.body) rememberOrigin(a);
    },
    true,
  );
}

/** The origin for a surface opening now: explicit, or the fresh last activation. */
function resolveOrigin(explicit) {
  if (explicit === null) return null;
  if (explicit !== undefined) {
    return explicit instanceof Element
      ? { rect: toRect(explicit.getBoundingClientRect()), el: explicit }
      : { rect: explicit, el: null };
  }
  const rec = freshOrigin(last, now());
  return rec && { rect: rec.rect, el: rec.el };
}

/** Re-measure the origin element if it is still on screen (it may have scrolled). */
function measure(o) {
  if (!o) return null;
  if (o.el?.isConnected) {
    const r = toRect(o.el.getBoundingClientRect());
    if (r.width || r.height) return r;
  }
  return o.rect;
}

// ------------------------------------------------------------ reduced motion

let reducedCheck = () =>
  typeof window !== 'undefined' &&
  (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
    document.documentElement.matches('[data-reduced-motion="true"], [data-motion="reduced"], .reduce-motion'));

/** Point the helper at the app's own motion setting (in addition to, or instead of, the OS one). @param {() => boolean} check */
export function setReducedMotionCheck(check) {
  reducedCheck = check;
}
export const prefersReducedMotion = () => reducedCheck();

// ---------------------------------------------------------------- animation

function plan(el, kind, rest, origin, opts) {
  const vp = { width: window.innerWidth, height: window.innerHeight };

  if (kind === 'swap') {
    const s = edgeShift(opts.from ?? 'left', SWAP_SHIFT_PX);
    return { transform: `translate(${s.x}px, ${s.y}px)`, fade: true };
  }
  if (kind === 'edge' || kind === 'toast') {
    const edge = opts.edge ?? attachedEdge(rest, vp);
    const along = edge === 'left' || edge === 'right' ? rest.width : rest.height;
    const s = edgeShift(edge, kind === 'edge' ? along : TOAST_SHIFT_PX);
    return { transform: `translate(${s.x}px, ${s.y}px)`, fade: true };
  }
  if (kind === 'popup') {
    const cs = getComputedStyle(el);
    const libOrigin =
      cs.getPropertyValue('--radix-popper-transform-origin').trim() || cs.getPropertyValue('--transform-origin').trim();
    return {
      transform: 'scale(0.96)',
      transformOrigin: libOrigin || (origin ? popupTransformOrigin(origin, rest) : 'top center'),
      fade: true,
    };
  }
  if (!origin) return { transform: `translate(0px, ${FALLBACK_RISE_PX}px)`, fade: true };
  const d = originOffset(origin, rest);
  if (kind === 'match') {
    const sx = rest.width ? origin.width / rest.width : 1;
    const sy = rest.height ? origin.height / rest.height : 1;
    return { transform: `translate(${d.x}px, ${d.y}px) scale(${sx}, ${sy})`, transformOrigin: 'center', fade: false };
  }
  const s = startScale(origin, rest);
  return { transform: `translate(${d.x}px, ${d.y}px) scale(${s})`, transformOrigin: 'center', fade: true };
}

function findBackdrop(el, opts) {
  if (opts.backdrop !== undefined) return opts.backdrop;
  const root = el.closest('[data-origin-root]');
  const b = root?.matches('[data-origin-backdrop]') ? root : root?.querySelector('[data-origin-backdrop]');
  return b && !b.contains(el) ? b : null;
}

/** A detached, inert, visually identical copy that plays the closing animation. */
function ghostOf(node) {
  const parent = node.parentNode;
  if (!parent || !(node instanceof HTMLElement)) return null;
  const ghost = /** @type {HTMLElement} */ (node.cloneNode(true));
  // Keep what the user saw: live form values and canvas pixels are not attributes.
  const src = node.querySelectorAll('input, textarea, select, canvas');
  const dst = ghost.querySelectorAll('input, textarea, select, canvas');
  src.forEach((s, i) => {
    const d = dst[i];
    if (s instanceof HTMLCanvasElement && d instanceof HTMLCanvasElement) d.getContext('2d')?.drawImage(s, 0, 0);
    else if ('value' in s && 'value' in d) d.value = s.value;
  });
  for (const n of [ghost, ...Array.from(ghost.querySelectorAll('[id], [autofocus]'))]) {
    n.removeAttribute('id');
    n.removeAttribute('autofocus');
  }
  ghost.setAttribute('aria-hidden', 'true');
  ghost.setAttribute('inert', '');
  ghost.style.pointerEvents = 'none';
  // An in-flow surface would keep its space while the copy plays: lift the copy out of the layout.
  const pos = getComputedStyle(node).position;
  if (pos === 'static' || pos === 'relative') {
    Object.assign(ghost.style, {
      position: 'absolute',
      left: `${node.offsetLeft}px`,
      top: `${node.offsetTop}px`,
      width: `${node.offsetWidth}px`,
      height: `${node.offsetHeight}px`,
      margin: '0',
      boxSizing: 'border-box',
    });
  }
  parent.insertBefore(ghost, node.nextSibling);
  return ghost;
}

/** The copy of `target` inside `ghostRoot`, found by its child-index path from `root`. */
function counterpart(root, target, ghostRoot) {
  const path = [];
  for (let n = target; n && n !== root; n = n.parentElement) {
    if (!n.parentElement) return null;
    path.unshift(Array.prototype.indexOf.call(n.parentElement.children, n));
  }
  let g = ghostRoot;
  for (const i of path) g = g?.children[i];
  return g ?? null;
}

/**
 * Play the opening of `el` (call it as soon as `el` is in the DOM, before paint:
 * a ref callback or layout effect). Returns `leave`, to call just before `el` is
 * removed; it plays the closing on a copy and never delays the removal.
 * @param {HTMLElement} el
 * @param {MotionKind} [kind]
 * @param {Options} [opts]
 * @returns {() => (() => void) | undefined} leave; it returns an undo for when the node stays after all (React StrictMode's extra detach in development)
 */
export function enter(el, kind = 'dialog', opts = {}) {
  if (typeof window === 'undefined' || typeof el.animate !== 'function') return () => undefined;
  installOriginTracker();
  const reduced = prefersReducedMotion();
  const rest = toRect(el.getBoundingClientRect());
  const restTransform = getComputedStyle(el).transform;
  const base = restTransform === 'none' ? '' : `${restTransform} `;
  const origin = resolveOrigin(opts.origin);
  const p = reduced ? { transform: '', fade: true } : plan(el, kind, rest, measure(origin), opts);
  // Only a surface that opens over the page fades a backdrop; a swap or popup inside a dialog must not.
  const backdrop =
    opts.backdrop !== undefined || kind === 'dialog' || kind === 'edge' || kind === 'match' ? findBackdrop(el, opts) : null;
  const restOpacity = getComputedStyle(el).opacity;

  if (reduced) {
    if (kind !== 'swap') el.animate([{ opacity: 0 }, { opacity: restOpacity }], { duration: REDUCED_FADE_MS });
  } else {
    el.animate(
      [
        { transform: base + p.transform, transformOrigin: p.transformOrigin ?? 'center' },
        { transform: restTransform, transformOrigin: p.transformOrigin ?? 'center' },
      ],
      { duration: OPEN_MS[kind], easing: kind === 'edge' || kind === 'toast' ? EASE_SLIDE : EASE_OPEN },
    );
    if (p.fade) el.animate([{ opacity: 0 }, { opacity: restOpacity }], { duration: FADE_IN_MS, easing: 'linear' });
  }
  backdrop?.animate([{ opacity: 0 }, { opacity: getComputedStyle(backdrop).opacity }], {
    duration: reduced ? REDUCED_FADE_MS : 200,
    easing: 'linear',
  });

  if (kind === 'swap') return () => undefined;
  let left = false;
  return function leave() {
    if (left || !el.isConnected) return undefined;
    left = true;
    const root = el.closest('[data-origin-root]') ?? el;
    const before = getComputedStyle(el);
    const fromTransform = before.transform;
    const fromOrigin = before.transformOrigin;
    const fromOpacity = before.opacity;
    const fromBackdrop = backdrop ? getComputedStyle(backdrop).opacity : '0';
    const ghost = ghostOf(root);
    if (!ghost) return undefined;
    const panel = root === el ? ghost : counterpart(root, el, ghost);
    const shade = backdrop && root !== backdrop ? counterpart(root, backdrop, ghost) : root === backdrop ? ghost : null;
    // The surface may have changed size since it opened; its rect is only trustworthy when not animating.
    const restNow = el.getAnimations().length ? rest : toRect(el.getBoundingClientRect());
    const end = reduced ? null : plan(el, kind, restNow, measure(origin), opts);
    const duration = reduced ? REDUCED_FADE_MS : CLOSE_MS[kind];
    const anims = [];
    if (panel) {
      anims.push(
        panel.animate(
          [
            // Same origin at both ends: interpolating it would slide the surface while it scales.
            { transform: fromTransform, transformOrigin: end?.transformOrigin ?? fromOrigin, opacity: fromOpacity },
            {
              transform: end ? base + end.transform : fromTransform,
              transformOrigin: end?.transformOrigin ?? fromOrigin,
              opacity: end && !end.fade ? fromOpacity : 0,
            },
          ],
          { duration, easing: EASE_CLOSE, fill: 'forwards' },
        ),
      );
      if (end && !end.fade) {
        // Shared element: stay solid while shrinking, fade only at the very end.
        anims.push(panel.animate([{ opacity: fromOpacity }, { opacity: 0 }], { duration: 60, delay: duration - 60, fill: 'forwards' }));
      }
    }
    if (shade && shade !== panel) {
      anims.push(shade.animate([{ opacity: fromBackdrop }, { opacity: 0 }], { duration, easing: 'linear', fill: 'forwards' }));
    }
    const done = () => ghost.remove();
    Promise.all(anims.map((a) => a.finished)).then(done, done);
    setTimeout(done, duration + 100); // backstop if the tab is hidden and animations never finish
    // Undo: the node stays after all (StrictMode re-attached it), so drop the copy and allow a later closing.
    return () => {
      anims.forEach((a) => a.cancel());
      done();
      left = false;
    };
  };
}

// Listen from the start, so the very first surface already knows what opened it.
if (typeof document !== 'undefined') installOriginTracker();
