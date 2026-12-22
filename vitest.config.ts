import {defineConfig} from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: [
        'src/lib/security.ts',
        'src/lib/format.ts',
        'src/lib/categorizer.ts',
        'src/lib/learning.ts',
        'src/lib/intelligence.ts',
        'src/lib/htmlMailRenderer.ts',
        'src/lib/imapClient.ts',
        'src/lib/mailboxes.ts',
        'src/lib/imapList.ts',
        'src/lib/backStack.ts',
        'src/lib/imapActions.ts',
        'src/lib/serverSync.ts',
        'src/lib/learnedFilters.ts',
        'src/lib/bulkActions.ts',
        'src/lib/serverFolders.ts',
        'src/lib/filterViews.ts',
        'src/lib/notifications.ts',
        'src/lib/permissions.ts',
        'src/lib/providers.ts',
        'src/lib/secureStorage.ts',
        'src/lib/mailFeatures.ts',
        'src/lib/desktop.ts',
        'src/lib/serverSorting.ts',
        'src/lib/mailListView.ts',
      ],
      reporter: ['text', 'html'],
    },
  },
});
