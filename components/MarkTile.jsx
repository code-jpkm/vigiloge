'use client';
// The random mark a load carries from the loading gate: two shapes and a number in one colour,
// sprayed or painted on top of the heap. Shown big so it can be copied by eye and picked at unloading.
const PAINT = { Red: ['#e5484d', '#fff'], Blue: ['#2f6df6', '#fff'], Green: ['#18a058', '#fff'], Yellow: ['#ffd21f', '#15171c'], White: ['#ffffff', '#15171c'] };

export default function MarkTile({ m, size = 'md', picked, onClick, testid }) {
  const [bg, fg] = PAINT[m.color] || ['#888', '#fff'];
  const Tag = onClick ? 'button' : 'span';
  return (
    <Tag type={onClick ? 'button' : undefined} className={`marktile ${size}${picked ? ' picked' : ''}`} style={{ background: bg, color: fg }} onClick={onClick} data-testid={testid} aria-label={`Mark ${m.shapes} ${m.num} in ${m.color}`}>
      <b>{m.shapes}</b><span className="num">{m.num}</span>
      {size !== 'sm' ? <small>{m.color}</small> : null}
    </Tag>
  );
}
