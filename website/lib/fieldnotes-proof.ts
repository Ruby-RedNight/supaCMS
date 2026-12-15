// A page-local exercise. Only the original published entry comes from the CMS.
export type Edition = { revision: number; title: string; summary: string };
export type Proof = {
  published: Edition;
  working: Edition;
  stage: 'edit' | 'review' | 'approved' | 'published';
};
type Action =
  | { type: 'edit'; field: 'title' | 'summary'; value: string }
  | { type: 'save' | 'revise' | 'approve' | 'publish' };
export function startProof(published: Edition): Proof {
  return { published, working: published, stage: 'edit' };
}
export function ready(proof: Proof) {
  const { title, summary } = proof.working;
  return (
    proof.stage === 'edit' &&
    !!title.trim() &&
    !!summary.trim() &&
    (title.trim() !== proof.published.title ||
      summary.trim() !== proof.published.summary)
  );
}
export function proofReducer(proof: Proof, action: Action): Proof {
  const { stage, working } = proof;
  switch (action.type) {
    case 'edit':
      if (stage !== 'edit') return proof;
      return {
        ...proof,
        working: {
          ...working,
          [action.field]: action.value.slice(
            0,
            action.field === 'title' ? 120 : 500,
          ),
        },
      };
    case 'save':
      if (!ready(proof)) return proof;
      return {
        ...proof,
        stage: 'review',
        working: {
          title: working.title.trim(),
          summary: working.summary.trim(),
          revision: working.revision + 1,
        },
      };
    case 'approve':
      return stage === 'review' ? { ...proof, stage: 'approved' } : proof;
    case 'revise':
      return stage === 'edit' ? proof : { ...proof, stage: 'edit' };
    case 'publish':
      return stage === 'approved'
        ? { ...proof, stage: 'published', published: working }
        : proof;
  }
}
