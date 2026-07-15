/**
 * The Magpie mascot logo. Single owner of the asset path so every Magpie
 * surface (Work Queue tab, board header, detail modal, empty state, the
 * quick-capture pop-out) stays in sync. `size` is the WIDTH — the source is
 * wider than tall, so height follows the aspect ratio.
 */
export default function MagpieMark({ size = 24, alt = '', style }: { size?: number; alt?: string; style?: React.CSSProperties }) {
  return <img src="/assets/magpie-logo.png" alt={alt} width={size} style={{ height: 'auto', objectFit: 'contain', display: 'block', ...style }} />
}
