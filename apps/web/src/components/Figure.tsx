// Mounts one hairline figure (@lucasmarkes/hairline, MIT). The package's /react entry imports all
// 33 figures, so we use the DOM entry and import only the figures a page needs.
import { useLayoutEffect, useRef } from 'react';
import type { Figure as HairlineFigure, HairlineOptions } from '@lucasmarkes/hairline';

type Mount = (el: HTMLElement, options?: HairlineOptions) => HairlineFigure;

export function Figure({
  mount,
  label,
  className,
}: {
  mount: Mount;
  label: string;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const figure = mount(ref.current!, { label });
    return () => figure.destroy();
  }, [mount, label]);
  return <div ref={ref} className={className} />;
}
