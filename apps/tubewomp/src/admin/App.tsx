import { Layout } from './components/Layout.tsx';
import { DeletePipePage } from './pages/DeletePipePage.tsx';
import { PipeEditorPage } from './pages/PipeEditorPage.tsx';
import { PipesPage } from './pages/PipesPage.tsx';
import { RunsPage } from './pages/RunsPage.tsx';
import { TransformersPage } from './pages/TransformersPage.tsx';
import { useRoute } from './router.ts';

export function App() {
  const route = useRoute();
  return (
    <Layout route={route}>
      {route.page === 'pipes' && <PipesPage />}
      {route.page === 'editor' && <PipeEditorPage key={route.pipeId} pipeId={route.pipeId} />}
      {route.page === 'runs' && <RunsPage pipeId={route.pipeId} />}
      {route.page === 'delete' && <DeletePipePage pipeId={route.pipeId} />}
      {route.page === 'transformers' && <TransformersPage />}
    </Layout>
  );
}
