import { useEffect, useId, useState } from 'react';
import { EyeOff } from 'lucide-react';
import { api, errorMessage } from './api';
import { Modal, useToast } from './ui';
import './post-appeal.css';

type Appeal = {
  status: 'pending' | 'approved' | 'rejected';
  resolutionNote: string;
};

export function PostVisibilityBadge({ postId, isAuthor }: { postId: number; isAuthor: boolean }) {
  const hintId = useId();
  const [open, setOpen] = useState(false);
  if (!isAuthor) return <span className="visibility-badge"><EyeOff size={12} /> 仅作者可见</span>;
  return <>
    <span className="post-appeal-trigger">
      <button type="button" className="visibility-badge" aria-describedby={hintId}
        aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <EyeOff size={12} /> 仅自己可见
      </button>
      <span className="post-appeal-tooltip" role="tooltip" id={hintId}>对处理有问题？申诉</span>
    </span>
    {open ? <PostAppealDialog postId={postId} onClose={() => setOpen(false)} /> : null}
  </>;
}

function PostAppealDialog({ postId, onClose }: { postId: number; onClose: () => void }) {
  const { notify } = useToast();
  const [appeal, setAppeal] = useState<Appeal | null>(null);
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const url = `/api/posts/${postId}/visibility-appeal`;
  useEffect(() => {
    let active = true;
    api.get<{ appeal: Appeal | null }>(url).then((data) => { if (active) setAppeal(data.appeal); })
      .catch((caught) => { if (active) setLoadError(errorMessage(caught)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [url]);

  async function submit() {
    if (busy || !reason.trim()) return;
    setBusy(true);
    setError('');
    try {
      const result = await api.post<{ appeal: Appeal }>(url, { reason });
      setAppeal(result.appeal);
      setReason('');
      notify('申诉已提交。', 'success');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  const canSubmit = !loading && !loadError && appeal?.status !== 'pending';
  return <Modal open onClose={busy ? () => {} : onClose} title="申请恢复帖子公开" footer={
    <>
      <button type="button" className="btn btn--ghost" disabled={busy} onClick={onClose}>关闭</button>
      {canSubmit ? <button type="button" className="btn btn--primary" disabled={busy || !reason.trim()}
        onClick={() => void submit()}>{busy ? '提交中…' : '提交申诉'}</button> : null}
    </>
  }>
    {loading ? <p role="status">正在读取申诉状态…</p> : null}
    {loadError ? <p className="form-error" role="alert">{loadError}</p> : null}
    {appeal?.status === 'pending' ? <p role="status">申诉已提交，等待管理员审核。</p> : null}
    {appeal?.status === 'rejected' ? <p className="post-appeal-note">上次申诉被驳回：{appeal.resolutionNote}</p> : null}
    {canSubmit ? <label className="field">
      <span className="field__label">申诉理由 <em>最多 500 字</em></span>
      <textarea rows={4} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
    </label> : null}
    {error ? <p className="form-error" role="alert">{error}</p> : null}
  </Modal>;
}
