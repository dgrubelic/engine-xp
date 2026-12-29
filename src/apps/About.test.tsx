import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { About } from './About';

describe('About', () => {
  afterEach(cleanup);

  it('states the MIT licence and holder next to the credits, and points to NOTICE', () => {
    render(<About windowId="w1" params={{}} />);
    const line = screen.getByText(/licensed under the MIT License/);
    expect(line.textContent).toContain('Copyright © 2026 Hamon.');
    expect(line.textContent).toContain('NOTICE file');
    // Plain text right before the credits heading, so it reads in order with them.
    const heading = screen.getByRole('heading', { name: 'Credits and licences' });
    expect(line.nextElementSibling).toBe(heading);
    expect(screen.getByRole('list', { name: 'Credits and licences' })).toBeTruthy();
  });

  it('names the licence of the pixel fonts XP.css bundles', () => {
    render(<About windowId="w1" params={{}} />);
    expect(screen.getByText(/Creative Commons Attribution-ShareAlike 3\.0/)).toBeTruthy();
    const dos = screen.getByText(/Zeh Fernando/);
    expect(dos.textContent).toContain(
      '“this font is free to use in whatever you want” (dafont.com',
    );
    expect(dos.textContent).toContain('comments, checked 2026-12-29)');
    const link = screen.getByRole('link', { name: 'dafont.com font page comments' });
    expect(link.getAttribute('href')).toBe(
      'https://www.dafont.com/font-comment.php?file=perfect_dos_vga_437',
    );
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noreferrer');
  });
});
