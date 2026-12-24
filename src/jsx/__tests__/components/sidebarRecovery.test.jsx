import React from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { render, screen, fireEvent, waitFor, act, cleanup } from '@testing-library/react';
import { it, expect, vi, afterEach } from 'vitest';
import { Categories } from '../../components/categories.jsx';
import { Tags } from '../../components/tags.jsx';
import { Categories as CategoryPage } from '../../pages/categories.jsx';
vi.mock('@laisky/js-utils', () => ({ default: { SHA256: async (key) => key } }));
vi.mock('../../library/base', () => ({
  graphqlQuery: vi.fn(),
  DurationDay: 86400000,
  KvKeyLanguage: 'language',
  KvKeyPrefixCache: 'cache',
  formatTs: () => '',
  ts2UTC: () => '',
  getUserLanguage: async () => 'en_US',
  isForce: () => false,
}));
vi.mock('../../library/storage.js', () => ({ getCache: async () => null, setCache: async () => {}, kvSubscribe: () => () => {} }));
vi.mock('../../components/sidebar.jsx', () => ({ Sidebar: () => null }));
vi.mock('../../components/Tooltip.jsx', () => ({ Tooltip: ({ children }) => children }));
vi.mock('../../library/failureReport.js', () => ({ reportFailure: vi.fn() }));

import { graphqlQuery } from '../../library/base';
import { reportFailure } from '../../library/failureReport.js';

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const mount = () =>
  render(
    <MemoryRouter>
      <Categories />
      <Tags />
    </MemoryRouter>
  );
it('sidebar failure leaves navigation and retries; ordinary success restores the previous functionality', async () => {
  graphqlQuery.mockRejectedValue(new TypeError('Failed to fetch'));
  mount();
  expect(await screen.findByRole('link', { name: 'All' })).toBeTruthy();
  expect(await screen.findByRole('button', { name: 'Retry loading categories' })).toBeTruthy();
  expect(await screen.findByRole('button', { name: 'Retry loading tags' })).toBeTruthy();
  expect(reportFailure.mock.calls.map((x) => x[0]).sort()).toEqual(['sidebar_categories', 'sidebar_tags']);
  expect(reportFailure.mock.calls.every((x) => x[2] === 'warning')).toBe(true);
  graphqlQuery.mockImplementation(async (q) =>
    q.includes('BlogTags') ? { BlogTags: ['sample-tag'] } : { BlogPostCategories: [{ name: 'Sample', url: 'sample' }] }
  );
  fireEvent.click(screen.getByRole('button', { name: 'Retry loading categories' }));
  fireEvent.click(screen.getByRole('button', { name: 'Retry loading tags' }));
  expect(await screen.findByRole('link', { name: 'Sample' })).toBeTruthy();
  expect(await screen.findByText('sample-tag')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Retry loading tags' })).toBeNull();
});
it('unmount cancels transport and does not report an obsolete request', async () => {
  const signals = [];
  graphqlQuery.mockImplementation(
    (_, _vars, _headers, { signal }) =>
      new Promise((_, reject) => {
        signals.push(signal);
        signal.addEventListener('abort', () => reject(new DOMException('Canceled', 'AbortError')));
      })
  );
  const rendered = mount();
  await waitFor(() => expect(signals).toHaveLength(2));
  rendered.unmount();
  await act(async () => {});
  expect(signals.every((s) => s.aborted)).toBe(true);
  expect(reportFailure).not.toHaveBeenCalled();
});

it('a category route exits its loading state on failure and renders articles on retry', async () => {
  graphqlQuery.mockRejectedValue(new TypeError('Failed to fetch'));
  render(
    <MemoryRouter initialEntries={['/categories/all/']}>
      <Routes>
        <Route path="/categories/:category/" element={<CategoryPage />} />
      </Routes>
    </MemoryRouter>
  );
  expect(await screen.findByRole('button', { name: 'Retry loading posts' })).toBeTruthy();
  expect(screen.queryByText('Loading posts…')).toBeNull();
  expect(reportFailure.mock.calls[0][0]).toBe('category_posts');
  expect(reportFailure.mock.calls[0][2]).toBe('error');
  expect(screen.getByText('Posts could not be loaded.')).toBeTruthy();
  graphqlQuery.mockResolvedValue({ BlogPosts: [{ name: 'sample', title: 'Sample post' }] });
  fireEvent.click(screen.getByRole('button', { name: 'Retry loading posts' }));
  expect(await screen.findByRole('link', { name: 'Sample post' })).toBeTruthy();
});
