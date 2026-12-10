import { ReactFlowProvider } from '@xyflow/react';
import { api } from '../api.ts';
import { PageState } from '../components/PageState.tsx';
import { Editor } from '../editor/Editor.tsx';
import { useLoad } from '../useLoad.ts';

export function PipeEditorPage({ pipeId }: { pipeId: string }) {
  const page = useLoad(async () => {
    const [pipe, runs, transformers] = await Promise.all([
      api.getPipe(pipeId),
      api.listRuns(pipeId, 1),
      api.listTransformers(),
    ]);
    return { pipe, lastRun: runs[0], transformers };
  }, pipeId);
  return (
    <PageState load={page}>
      {(data) => (
        <ReactFlowProvider>
          <Editor pipe={data.pipe} lastRun={data.lastRun} transformers={data.transformers} />
        </ReactFlowProvider>
      )}
    </PageState>
  );
}
