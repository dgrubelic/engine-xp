import { describe, expect, test } from 'vitest';

/**
 * Wingy's flap (#148) is CSS only: two short flaps while announcing, none with reduced motion.
 * Read with node:fs (Vitest hands CSS imports to the bundler empty).
 */
type Fs = { readFileSync(path: string, encoding: 'utf8'): string };
const node = (
  globalThis as unknown as {
    process: { getBuiltinModule(id: string): unknown; cwd(): string };
  }
).process;
const fs = node.getBuiltinModule('node:fs') as Fs;
const css = fs.readFileSync(`${node.cwd()}/src/index.css`, 'utf8');

describe('Wingy flap (#148)', () => {
  test('two 300 ms flaps from the foot of the wing while announcing, no idle animation', () => {
    const rule = /\.assistant__figure\.is-announcing img \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toContain('animation: wingy-flap 300ms ease-in-out 2;');
    expect(rule).toContain('transform-origin: 35% 93%;');
    expect(css).toMatch(/@keyframes wingy-flap \{\s*50% \{\s*transform: rotate\(-6deg\);/);
    // The only animation on the figure is the announcing one.
    expect(css.match(/wingy-flap/g)).toHaveLength(2);
  });

  test('reduced motion: no flap, only the pose changes', () => {
    // The body of every reduced-motion media block (braces matched, so nested rules stay in).
    const blocks: string[] = [];
    const head = '@media (prefers-reduced-motion: reduce) {';
    for (let at = css.indexOf(head); at !== -1; at = css.indexOf(head, at + 1)) {
      let depth = 1;
      let end = at + head.length;
      while (depth > 0 && end < css.length) {
        if (css[end] === '{') depth += 1;
        if (css[end] === '}') depth -= 1;
        end += 1;
      }
      blocks.push(css.slice(at + head.length, end - 1));
    }
    // The off rule must use the flap rule's own selector: a plainer `.assistant__figure img`
    // loses on specificity and Wingy still flaps.
    const off = blocks
      .map((body) => /(?:^|\})\s*\.assistant__figure\.is-announcing img \{([^}]*)\}/.exec(body))
      .find(Boolean);
    expect(off?.[1]).toContain('animation: none;');
  });
});
