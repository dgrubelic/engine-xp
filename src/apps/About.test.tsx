import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, describe, expect, it } from 'vitest';
import tauriConf from '../../src-tauri/tauri.conf.json';
import { ErrorDialogProvider } from '../hermes/ErrorDialog';
import { LICENCE_TEXTS_PLACE } from '../hermes/files';
import { About } from './About';

const desktop = globalThis as { isTauri?: boolean };
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function renderAbout() {
  return render(
    <ErrorDialogProvider>
      <About windowId="w1" params={{}} />
    </ErrorDialogProvider>,
  );
}

/** Repo files read with Node (Vitest hands raw imports back empty; no Node types here). */
function repoFile(path: string): string | null {
  const node = (
    globalThis as unknown as {
      process: { getBuiltinModule(id: string): unknown; cwd(): string };
    }
  ).process;
  const fs = node.getBuiltinModule('node:fs') as {
    existsSync(path: string): boolean;
    readFileSync(path: string, encoding: 'utf8'): string;
  };
  const full = `${node.cwd()}/${path}`;
  return fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : null;
}

describe('About', () => {
  afterEach(async () => {
    await act(tick);
    cleanup();
    clearMocks();
    delete desktop.isTauri;
  });

  it('states the MIT licence and holder next to the credits, and points to NOTICE', () => {
    renderAbout();
    const line = screen.getByText(/licensed under the MIT License/);
    expect(line.textContent).toContain('Copyright © 2026 Davor Grubelić.');
    expect(line.textContent).toContain('NOTICE file');
    // Plain text right before the credits heading, so it reads in order with them.
    const heading = screen.getByRole('heading', { name: 'Credits and licences' });
    expect(line.nextElementSibling).toBe(heading);
    expect(screen.getByRole('list', { name: 'Credits and licences' })).toBeTruthy();
  });

  it('says the project is not affiliated with Microsoft and ships none of its assets', () => {
    renderAbout();
    const notice = screen.getByText(/not affiliated with, endorsed or sponsored by Microsoft/);
    expect(notice.textContent).toContain("The project ships none of Microsoft's assets");
  });

  it('names the licence of the pixel fonts XP.css bundles', () => {
    renderAbout();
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

  it('says where the full licence texts are in the app', () => {
    renderAbout();
    const line = screen.getByText(/^Full licence texts:/);
    expect(line.textContent).toContain('LICENSE, NOTICE and THIRD-PARTY-LICENSES.txt');
    expect(line.textContent).toContain('in Engine XP.app/Contents/Resources.');
  });

  it('Open Licence Texts asks the app to open its own file, with nothing else sent', async () => {
    desktop.isTauri = true;
    const calls: { cmd: string; args: unknown }[] = [];
    mockIPC((cmd, args) => {
      calls.push({ cmd, args });
      return null;
    });
    renderAbout();
    fireEvent.click(screen.getByRole('button', { name: 'Open Licence Texts' }));
    await act(tick);
    expect(calls.map((c) => c.cmd)).toEqual(['open_licence_texts']);
    expect(calls[0]?.args ?? {}).toEqual({});
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('shows a failure to open it in the XP error dialog', async () => {
    desktop.isTauri = true;
    mockIPC(() => {
      // Tauri rejects with the command's serialised error.
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      return Promise.reject({
        kind: 'exit',
        command: 'open THIRD-PARTY-LICENSES.txt',
        code: 1,
        stdout: '',
        stderr: 'The file does not exist.',
      });
    });
    renderAbout();
    fireEvent.click(screen.getByRole('button', { name: 'Open Licence Texts' }));
    await act(tick);
    const box = screen.getByRole('alertdialog');
    expect(box.textContent).toContain('THIRD-PARTY-LICENSES.txt');
  });
});

describe('licence texts in the app bundle', () => {
  it('tauri.conf.json ships LICENSE, NOTICE and the generated texts at the Resources root', () => {
    expect(tauriConf.bundle.resources).toEqual({
      '../LICENSE': 'LICENSE',
      '../NOTICE': 'NOTICE',
      '../docs/licenses/THIRD-PARTY-LICENSES.txt': 'THIRD-PARTY-LICENSES.txt',
    });
    expect(LICENCE_TEXTS_PLACE).toBe(`${tauriConf.productName}.app/Contents/Resources`);
    for (const source of Object.keys(tauriConf.bundle.resources)) {
      expect(repoFile(source.replace('../', '')), source).not.toBeNull();
    }
  });

  it('the generated file holds the font, wallpaper and standard licence texts', () => {
    const texts = repoFile('docs/licenses/THIRD-PARTY-LICENSES.txt') ?? '';
    expect(texts).toContain('Generated by `node scripts/third-party-licenses.mjs`');
    expect(texts).toContain('Perfect DOS VGA 437 Win');
    expect(texts).toContain('Unsplash License');
    const standard = texts.slice(texts.indexOf('3. Standard licence texts'));
    for (const id of ['Apache-2.0', 'BSD-3-Clause', 'CC-BY-SA-3.0', 'MIT', 'MPL-2.0', 'Zlib']) {
      expect(standard, id).toContain(`\n${id}\n${'-'.repeat(id.length)}\n`);
    }
    // The full texts, not only names.
    expect(standard).toContain('Attribution-ShareAlike 3.0 Unported');
    expect(standard).toContain('Mozilla Public License Version 2.0');
  });
});
