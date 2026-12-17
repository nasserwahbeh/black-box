import { view } from '@forge/bridge';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { BlackBoxApp } from './black-box-app';
import './styles.css';

const queryClient = new QueryClient({
    defaultOptions: {
        queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 30_000 },
    },
});

const mount = async (): Promise<void> => {
    await view.theme.enable();

    const context = await view.getContext();
    const root = document.getElementById('root');

    if (root === null) {
        throw new Error('The page has no #root element.');
    }

    createRoot(root).render(
        <StrictMode>
            <QueryClientProvider client={queryClient}>
                <BlackBoxApp surface={context.moduleKey === 'black-box-issue-panel' ? 'issue-panel' : 'console'} />
            </QueryClientProvider>
        </StrictMode>,
    );
};

void mount();
