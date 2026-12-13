import React, { useCallback, useEffect, useId, useInsertionEffect, useRef } from 'react';
import { logo } from '@/assets';
import { useOriginMotion } from '@/hooks/useOriginMotion';

export default function Modal({ isOpen, title, message, confirmLabel = 'Confirm', confirmDanger = false, onConfirm, onCancel, closeOnEscape = true, children }) {
  const motionRef = useOriginMotion('dialog');
  const panel = useRef(null);
  const panelRef = useCallback((el) => { panel.current = el; motionRef(el); }, [motionRef]);
  const titleId = useId();
  // Parents pass a new function on every render; the effect below must not move focus again for that.
  const escape = useRef(null);
  useEffect(() => { escape.current = closeOnEscape ? onCancel : null; });

  // Before a field with autoFocus takes it.
  const opener = useRef(null);
  useInsertionEffect(() => { if (isOpen) opener.current = document.activeElement; }, [isOpen]);

  // Focus moves in, Tab stays inside, Escape cancels, and focus returns to what opened it.
  useEffect(() => {
    if (!isOpen) return undefined;
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus({ preventScroll: true });
    const onKey = (e) => {
      if (e.key === 'Escape') { escape.current?.(); return; }
      if (e.key !== 'Tab' || !panel.current) return;
      const items = panel.current.querySelectorAll('a[href], button:not(:disabled):not([hidden]), input:not(:disabled), textarea, select');
      const active = document.activeElement;
      const atEnd = active === (e.shiftKey ? items[0] : items[items.length - 1]);
      if (!atEnd && active !== panel.current && panel.current.contains(active)) return;
      e.preventDefault();
      items[e.shiftKey ? items.length - 1 : 0].focus();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      opener.current?.focus({ preventScroll: true });
    };
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div
      data-origin-root
      style={{
        position: 'fixed', inset: 0, zIndex: 1000,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 24,
      }}
      onClick={onCancel}
    >
      <div data-origin-backdrop style={{ position: 'absolute', inset: 0, background: 'rgba(11, 16, 32, 0.8)', backdropFilter: 'blur(8px)' }} />
      <div
        ref={panelRef}
        className="card"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        style={{ outline: 'none', position: 'relative', width: '100%', maxWidth: 480, boxShadow: '0 8px 48px rgba(0,0,0,0.6)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id={titleId} style={{ fontFamily: 'var(--font-display)', fontSize: 18, fontWeight: 700, marginBottom: 12 }}>
          {title}
        </h3>
        {message && (
          <p style={{ color: 'var(--muted)', fontSize: 14, marginBottom: 24 }}>{message}</p>
        )}
        {children}
        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: children ? 16 : 0 }}>
          <button className="btn btn-ghost" onClick={onCancel}>Cancel</button>
          <button
            className={`btn ${confirmDanger ? 'btn-danger' : 'btn-primary'}`}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
