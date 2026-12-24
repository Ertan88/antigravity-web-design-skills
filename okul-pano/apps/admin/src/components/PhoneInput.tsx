import { maskPhone, PHONE_TEMPLATE, phoneProblem } from '@okulpano/shared';
import { useLayoutEffect, useRef, useState } from 'react';
import { Field, Input } from './ui.tsx';

/** Telefon kutusu: yazarken şablona oturur, kutudan çıkınca eksik ya da yanlış numara uyarısı verir */
export function PhoneField({
  label,
  value,
  onChange,
  error,
  required,
  template = PHONE_TEMPLATE,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  required?: boolean;
  template?: string;
}) {
  const caret = useRef<{ el: HTMLInputElement; right: number; back: boolean } | null>(null);
  const [, redraw] = useState(0);
  const [left, setLeft] = useState(false);
  const problem = error ?? (left ? (phoneProblem(value) ?? undefined) : undefined);
  // Ortadan düzeltirken imleç sona atlamaz: sağında kalan hane sayısı korunur
  useLayoutEffect(() => {
    const c = caret.current;
    caret.current = null;
    if (!c) return;
    const v = c.el.value;
    let pos = v.length;
    for (let n = c.right; n > 0 && pos > 0; ) if (/\d/.test(v[--pos]!)) n--;
    if (c.back && v[pos - 1] === ' ') pos--;
    c.el.setSelectionRange(pos, pos);
  });
  return (
    <Field label={label} error={problem}>
      {(id) => (
        <Input
          id={id}
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          required={required}
          maxLength={30}
          placeholder={template}
          value={value}
          invalid={Boolean(problem)}
          onFocus={() => setLeft(false)}
          onBlur={() => setLeft(true)}
          onChange={(e) => {
            const el = e.target;
            const at = el.selectionStart ?? el.value.length;
            caret.current = { el, right: el.value.slice(at).replace(/\D/g, '').length, back: (e.nativeEvent as InputEvent).inputType === 'deleteContentBackward' };
            onChange(maskPhone(el.value));
            redraw((n) => n + 1);
          }}
        />
      )}
    </Field>
  );
}
