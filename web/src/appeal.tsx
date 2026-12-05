import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  Camera,
  CheckCircle2,
  FileWarning,
  IdCard,
  LoaderCircle,
  LockKeyhole,
  ShieldCheck,
  Upload,
  UserRound,
  X,
} from 'lucide-react';
import { api, errorMessage, fieldErrors } from './api';
import { useToast } from './ui';

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

export function AppealPage() {
  const { notify } = useToast();
  const [studentId, setStudentId] = useState('');
  const [realName, setRealName] = useState('');
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [submitted, setSubmitted] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.title = '学号申诉 · 十一校园墙';
  }, []);

  useEffect(() => {
    if (!photo) {
      setPreview('');
      return;
    }
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  function choosePhoto(file: File | undefined) {
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('请上传 JPG、PNG 或 WebP 格式的照片。');
      return;
    }
    if (file.size > MAX_PHOTO_BYTES) {
      setError('照片不能超过 5 MB。');
      return;
    }
    setError('');
    setPhoto(file);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!photo) {
      setError('请上传校园卡正面照片，管理员需要据此核实身份。');
      return;
    }
    setBusy(true);
    setError('');
    setFields({});
    try {
      const form = new FormData();
      form.append('studentId', studentId.trim());
      form.append('realName', realName.trim());
      form.append('note', note.trim());
      form.append('card', photo);
      await api.upload<{ ok: boolean; message: string }>(
        '/api/appeals',
        form,
      );
      setSubmitted(true);
      notify('申诉已提交。', 'success');
    } catch (caught) {
      setFields(fieldErrors(caught));
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  if (submitted) {
    return (
      <div className="page-container narrow-page">
        <div className="state-card state-card--success">
          <span className="state-card__icon">
            <CheckCircle2 size={34} />
          </span>
          <span className="eyebrow">APPEAL RECEIVED</span>
          <h1>申诉已经提交</h1>
          <p>
            符合受理条件的申请会由管理员核对校园卡照片和学校名单。为保护隐私，本站不会公开学号是否已注册。
            核实通过后，被抢注的账号及其发布的内容会被注销。
          </p>
          <div className="state-card__note">
            <LockKeyhole size={16} />
            校园卡照片仅用于身份核验，不会公开，也不会出现在帖子中。
          </div>
          <div className="state-card__actions">
            <Link className="btn btn--primary" to="/login">
              返回登录
            </Link>
            <Link className="btn btn--ghost" to="/">
              回到首页
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page-container appeal-page">
      <Link className="back-link" to="/login">
        <ArrowLeft size={15} /> 返回登录
      </Link>

      <div className="appeal-layout">
        <section className="appeal-main">
          <header className="appeal-head">
            <span className="eyebrow">ACCOUNT APPEAL</span>
            <h1>这个学号，不是你注册的？</h1>
            <p>
              如果你发现自己对应的学号已经被别人抢先注册，可以提交申诉。我们会核对校园卡照片和学校名单，
              确认后注销该账号，并删除它此前发布的所有内容与操作。
            </p>
          </header>

          <form className="appeal-form" onSubmit={submit}>
            <div className="form-grid">
              <label className="field">
                <span className="field__label">学号</span>
                <div className="input-affix">
                  <IdCard size={17} className="input-affix__icon" />
                  <input
                    type="text"
                    value={studentId}
                    onChange={(event) => setStudentId(event.target.value.replace(/\s/g, ''))}
                    placeholder="你的学号"
                    required
                    autoFocus
                    aria-invalid={Boolean(fields.studentId)}
                  />
                </div>
                {fields.studentId ? <b className="field__error">{fields.studentId}</b> : null}
              </label>
              <label className="field">
                <span className="field__label">真实姓名</span>
                <div className="input-affix">
                  <UserRound size={17} className="input-affix__icon" />
                  <input
                    type="text"
                    value={realName}
                    onChange={(event) => setRealName(event.target.value)}
                    placeholder="与学校名单一致"
                    required
                    aria-invalid={Boolean(fields.realName)}
                  />
                </div>
                {fields.realName ? <b className="field__error">{fields.realName}</b> : null}
              </label>
            </div>

            <div className="field">
              <span className="field__label">
                校园卡正面照片 <em>必需</em>
              </span>
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                hidden
                onChange={(event) => choosePhoto(event.target.files?.[0])}
              />
              {photo && preview ? (
                <div className="photo-preview">
                  <img src={preview} alt="待上传的校园卡照片预览" />
                  <div>
                    <strong>{photo.name}</strong>
                    <span>{(photo.size / 1024 / 1024).toFixed(2)} MB</span>
                    <button
                      type="button"
                      onClick={() => {
                        setPhoto(null);
                        if (fileRef.current) fileRef.current.value = '';
                      }}
                    >
                      <X size={14} /> 移除
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="photo-drop"
                  onClick={() => fileRef.current?.click()}
                >
                  <span className="photo-drop__icon">
                    <Camera size={26} />
                  </span>
                  <strong>上传校园卡正面照片</strong>
                  <span>JPG / PNG / WebP，最大 5 MB。请确保姓名和学号清晰可见。</span>
                  <span className="btn btn--ghost btn--sm">
                    <Upload size={14} /> 选择照片
                  </span>
                </button>
              )}
            </div>

            <label className="field">
              <span className="field__label">
                补充说明 <em>选填，500 字以内</em>
              </span>
              <textarea
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="例如：我从未注册过校园墙，这个昵称我也不认识。"
                maxLength={500}
                rows={4}
              />
              <span className="field__meta">
                <span>{note.length}/500</span>
              </span>
            </label>

            {error ? <p className="form-error form-error--boxed">{error}</p> : null}

            <div className="appeal-submit">
              <button type="submit" className="btn btn--primary" disabled={busy}>
                {busy ? <LoaderCircle className="spin" size={17} /> : <ShieldCheck size={17} />}
                {busy ? '正在提交申诉' : '提交申诉'}
              </button>
              <p>
                提交申诉不代表账号会自动归还。管理员会人工核实，处理结果不会公开你的照片。
              </p>
            </div>
          </form>
        </section>

        <aside className="appeal-aside">
          <section className="side-card">
            <h2>
              <FileWarning size={17} /> 需要准备什么
            </h2>
            <ol className="number-list">
              <li>校园卡正面照片，姓名和学号清晰可见。</li>
              <li>与学校名单一致的学号和真实姓名。</li>
              <li>可选的补充说明，帮助管理员判断。</li>
            </ol>
          </section>
          <section className="side-card side-card--muted">
            <h2>处理流程</h2>
            <ol className="timeline-list">
              <li>
                <span>1</span>提交申诉
              </li>
              <li>
                <span>2</span>管理员核对照片与名单
              </li>
              <li>
                <span>3</span>核实通过，注销冒用账号并清理其内容
              </li>
            </ol>
          </section>
          <section className="side-card side-card--rules">
            <h2>
              <LockKeyhole size={16} /> 隐私说明
            </h2>
            <p>
              照片只用于本次身份核验。管理员处理后，照片仍会按日志保留期限保存，不会用于其他用途。
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}
