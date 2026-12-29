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
    expect(screen.getByText(/Zeh Fernando/)).toBeTruthy();
  });
});
