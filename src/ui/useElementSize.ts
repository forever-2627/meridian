import { useLayoutEffect, useState, type RefObject } from 'react';

/** The size of an element, in CSS pixels. Zero until it has been laid out. */
export interface ElementSize {
  readonly width: number;
  readonly height: number;
}

/**
 * Watch an element's size.
 *
 * A layout effect rather than an effect, because the first measurement has to
 * happen before the browser paints: a map that renders once at zero by zero and
 * again at its real size shows a blank frame, and at low zoom that frame is the
 * whole world flashing.
 *
 * Falls back to a single measurement where `ResizeObserver` is missing, which is
 * every server render and every test environment without a DOM. A map that
 * refused to size itself there would take the whole page down with it.
 */
export function useElementSize(ref: RefObject<HTMLElement | null>): ElementSize {
  const [size, setSize] = useState<ElementSize>({ width: 0, height: 0 });

  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;

    const measure = (): void => {
      const box = element.getBoundingClientRect();
      setSize((held) =>
        held.width === box.width && held.height === box.height
          ? held
          : { width: box.width, height: box.height },
      );
    };
    measure();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);

  return size;
}
