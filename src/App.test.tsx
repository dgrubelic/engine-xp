import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { App } from './App';
import { APP_TITLE } from './config';

test('renders the placeholder window with the app title', () => {
  render(<App />);

  expect(screen.getByRole('heading', { level: 1, name: APP_TITLE })).toBeTruthy();
  expect(screen.getByRole('main')).toBeTruthy();
});
