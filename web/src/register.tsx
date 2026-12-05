import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  AtSign,
  CheckCircle2,
  Eye,
  EyeOff,
  IdCard,
  LoaderCircle,
  Mail,
  ShieldAlert,
  ShieldCheck,
  UserRound,
} from 'lucide-react';
import { ApiError, api, errorMessage, fieldErrors, queryString, safeNext } from './api';
import { useAuth } from './auth';
import { Spinner, useToast } from './ui';

type Step = 1 | 2 | 3;

interface RegisterDraft {
  draftToken: string;
  email: string;
  expiresAt: string;
  devCode: string;
}

import { useMeta } from './meta';

export function RegisterPage() {
  const { features } = useMeta();
  const { user, loading, adoptSession } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const target = safeNext(params.get('next'));
  const [step, setStep] = useState<Step>(1);
  const [studentId, setStudentId] = useState(params.get('studentId') || '');
  const [realName, setRealName] = useState(params.get('name') || '');
  const [nickname, setNickname] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [draft, setDraft] = useState<RegisterDraft | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [studentTaken, setStudentTaken] = useState(false);
  const [invalidated, setInvalidated] = useState(false);

  useEffect(() => {
    document.title = '注册 · 十一校园墙';
  }, []);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  if (loading) {
    return (
      <div className="page-loading">
        <Spinner label="正在确认登录状态" />
      </div>
    );
  }
  if (user) {
    return <RegisterAlreadyIn nickname={user.nickname} target={target} />;
  }

  function handleError(caught: unknown) {
    setFields(fieldErrors(caught));
    setError(errorMessage(caught));
    if (caught instanceof ApiError) {
      if (caught.code === 'STUDENT_TAKEN') setStudentTaken(true);
      if (caught.code === 'CODE_INVALIDATED') setInvalidated(true);
    }
  }

  async function precheck(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    setFields({});
    setStudentTaken(false);
    if (password !== confirmPassword) {
      setFields({ confirmPassword: '两次输入的密码不一致。' });
      setError('两次输入的密码不一致。');
      return;
    }
    if (password.length < 8) {
      setFields({ password: '密码至少需要 8 位。' });
      setError('密码至少需要 8 位。');
      return;
    }
    setBusy(true);
    try {
      await api.post('/api/auth/register/precheck', {
        studentId: studentId.trim(),
        realName: realName.trim(),
        nickname: nickname.trim(),
      });
      setStep(2);
    } catch (caught) {
      handleError(caught);
    } finally {
      setBusy(false);
    }
  }

  async function beginRegistration(bindEmail: boolean) {
    setBusy(true);
    setError('');
    setFields({});
    try {
      const payload = await api.post<{
        requiresEmailVerification: boolean;
        user?: Parameters<typeof adoptSession>[0];
        csrfToken?: string;
        draftToken?: string;
        email?: string;
        expiresAt?: string;
        devCode?: string;
      }>('/api/auth/register', {
        studentId: studentId.trim(),
        realName: realName.trim(),
        nickname: nickname.trim(),
        password,
        confirmPassword,
        email: bindEmail ? email.trim() : '',
      });
      if (!payload.requiresEmailVerification && payload.user && payload.csrfToken) {
        adoptSession(payload.user, payload.csrfToken);
        notify('注册成功，欢迎来到校园墙。', 'success');
        navigate(target, { replace: true });
        return;
      }
      if (payload.draftToken && payload.email) {
        setDraft({
          draftToken: payload.draftToken,
          email: payload.email,
          expiresAt: payload.expiresAt || '',
          devCode: payload.devCode || '',
        });
        setStep(3);
        setCooldown(60);
        notify('验证码已发送，请查收邮箱。');
      }
    } catch (caught) {
      handleError(caught);
    } finally {
      setBusy(false);
    }
  }

  async function verifyCode(event: React.FormEvent) {
    event.preventDefault();
    if (!draft) return;
    setBusy(true);
    setError('');
    setFields({});
    try {
      const payload = await api.post<{
        user: Parameters<typeof adoptSession>[0];
        csrfToken: string;
      }>('/api/auth/register/verify', {
        draftToken: draft.draftToken,
        code,
      });
      adoptSession(payload.user, payload.csrfToken);
      notify('邮箱验证完成，欢迎加入。', 'success');
      navigate(target, { replace: true });
    } catch (caught) {
      handleError(caught);
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    if (!draft) return;
    setBusy(true);
    setError('');
    setInvalidated(false);
    try {
      const payload = await api.post<{ sent: boolean; expiresAt: string; devCode?: string }>(
        '/api/auth/register/resend',
        { draftToken: draft.draftToken },
      );
      setDraft({
        ...draft,
        expiresAt: payload.expiresAt,
        devCode: payload.devCode || '',
      });
      setCode('');
      setCooldown(60);
      notify('新的验证码已发送。', 'success');
    } catch (caught) {
      handleError(caught);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-page page-container">
      <div className="register-shell">
        <ol className="stepper" aria-label="注册步骤">
          <li className={step >= 1 ? 'is-done' : ''} aria-current={step === 1 ? 'step' : undefined}>
            <span>1</span>
            <div>
              <strong>身份信息</strong>
              <small>学号、姓名、昵称</small>
            </div>
          </li>
          <li className={step >= 2 ? 'is-done' : ''} aria-current={step === 2 ? 'step' : undefined}>
            <span>2</span>
            <div>
              <strong>绑定邮箱</strong>
              <small>可以暂时留空</small>
            </div>
          </li>
          <li className={step >= 3 ? 'is-done' : ''} aria-current={step === 3 ? 'step' : undefined}>
            <span>3</span>
            <div>
              <strong>验证邮箱</strong>
              <small>6 位验证码</small>
            </div>
          </li>
        </ol>

        <section className="auth-card register-card" aria-labelledby="register-title">
          {step === 1 ? (
            <>
              <header className="auth-card__head">
                <span className="eyebrow">JOIN THE WALL</span>
                <h1 id="register-title">用学号注册</h1>
                <p>学号和姓名须与学生名单一致。昵称是你在校园墙上的唯一名字。</p>
              </header>
              <form className="form-stack" onSubmit={precheck}>
                <div className="form-grid">
                  <label className="field">
                    <span className="field__label">学号</span>
                    <div className="input-affix">
                      <IdCard size={17} className="input-affix__icon" />
                      <input
                        type="text"
                        inputMode="numeric"
                        autoComplete="off"
                        value={studentId}
                        onChange={(event) => setStudentId(event.target.value.replace(/\s/g, ''))}
                        placeholder="例如 20240012"
                        minLength={4}
                        maxLength={20}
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
                        autoComplete="name"
                        value={realName}
                        onChange={(event) => setRealName(event.target.value)}
                        placeholder="用于身份核验"
                        maxLength={40}
                        required
                        aria-invalid={Boolean(fields.realName)}
                      />
                    </div>
                    {fields.realName ? <b className="field__error">{fields.realName}</b> : null}
                  </label>
                </div>

                <label className="field">
                  <span className="field__label">
                    昵称 <em>2–20 字，公开可见</em>
                  </span>
                  <input
                    type="text"
                    autoComplete="username"
                    value={nickname}
                    onChange={(event) => setNickname(event.target.value)}
                    placeholder="例如：林间晚风"
                    minLength={2}
                    maxLength={20}
                    required
                    aria-invalid={Boolean(fields.nickname)}
                  />
                  {fields.nickname ? <b className="field__error">{fields.nickname}</b> : null}
                </label>

                <div className="form-grid">
                  <label className="field">
                    <span className="field__label">密码</span>
                    <div className="input-affix">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        placeholder="至少 8 位"
                        minLength={8}
                        maxLength={128}
                        required
                        aria-invalid={Boolean(fields.password)}
                      />
                      <button
                        type="button"
                        className="input-affix__button"
                        onClick={() => setShowPassword((value) => !value)}
                        aria-label={showPassword ? '隐藏密码' : '显示密码'}
                      >
                        {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                      </button>
                    </div>
                    {fields.password ? <b className="field__error">{fields.password}</b> : null}
                  </label>
                  <label className="field">
                    <span className="field__label">确认密码</span>
                    <input
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(event) => setConfirmPassword(event.target.value)}
                      placeholder="再输入一次"
                      required
                      aria-invalid={Boolean(fields.confirmPassword)}
                    />
                    {fields.confirmPassword ? (
                      <b className="field__error">{fields.confirmPassword}</b>
                    ) : null}
                  </label>
                </div>

                {error ? <p className="form-error">{error}</p> : null}

                {studentTaken ? (
                  <div className="appeal-callout" role="alert">
                    <ShieldAlert size={20} />
                    <div>
                      <strong>这个学号已经完成注册</strong>
                      <p>如果不是你注册的，可以提交校园卡照片申诉。管理员核实后会注销该账号。</p>
                      <Link
                        className="btn btn--ghost btn--sm"
                        to="/appeal"
                      >
                        不是我注册的？去申诉 <ArrowRight size={14} />
                      </Link>
                    </div>
                  </div>
                ) : null}

                <button type="submit" className="btn btn--primary btn--wide" disabled={busy}>
                  {busy ? <LoaderCircle className="spin" size={17} /> : <ShieldCheck size={17} />}
                  {busy ? '正在核验名单' : '核对名单，下一步'}
                </button>
                <p className="auth-fineprint">
                  继续即表示你同意 <Link to="/disclaimer">免责声明与社区约定</Link>。真名和学号不会公开展示。
                </p>
              </form>
            </>
          ) : null}

          {step === 2 ? (
            <>
              <header className="auth-card__head">
                <span className="eyebrow">OPTIONAL, FOR NOW</span>
                <h1 id="register-title">绑定一个邮箱</h1>
                <p>
                  绑定后可以用邮箱验证码登录，也方便以后找回账号。如果邮箱服务未启用，可以留空完成注册。
                </p>
              </header>
              <div className="identity-confirm">
                <CheckCircle2 size={18} />
                <span>
                  已核验：<strong>{realName}</strong> · 学号 {studentId} · 昵称 {nickname}
                </span>
                <button type="button" onClick={() => setStep(1)}>
                  修改
                </button>
              </div>
              <form
                className="form-stack"
                onSubmit={(event) => {
                  event.preventDefault();
                  void beginRegistration(true);
                }}
              >
                <label className="field">
                  <span className="field__label">
                    邮箱 <em>选填</em>
                  </span>
                  <div className="input-affix">
                    <AtSign size={17} className="input-affix__icon" />
                    <input
                      type="email"
                       disabled={!features.emailEnabled}
                      autoComplete="email"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      placeholder="name@example.com"
                    />
                  </div>
                  {fields.email ? <b className="field__error">{fields.email}</b> : null}
                </label>
                <div className="email-actions">
                  <button type="submit" className="btn btn--primary" disabled={!features.emailEnabled || busy || !email.trim()}>
                    {busy ? <LoaderCircle className="spin" size={17} /> : <Mail size={17} />}
                    验证邮箱
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost"
                    disabled={busy}
                    onClick={() => void beginRegistration(false)}
                  >
                    暂时留空，直接完成注册
                  </button>
                </div>
                {error ? <p className="form-error">{error}</p> : null}
                <p className="auth-fineprint">
                  留空注册后，仍可在后台由管理员协助处理账号问题。邮箱验证码在演示环境会直接显示。
                </p>
              </form>
            </>
          ) : null}

          {step === 3 && draft ? (
            <>
              <header className="auth-card__head">
                <span className="eyebrow">ONE LAST STEP</span>
                <h1 id="register-title">查看邮箱</h1>
                <p>
                  6 位验证码已发送到 <strong>{draft.email}</strong>，10 分钟内有效。输错 5 次验证码会直接失效。
                </p>
              </header>
              <form className="form-stack" onSubmit={verifyCode}>
                <label className="field">
                  <span className="field__label">验证码</span>
                  <input
                    className="code-input"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="\d{6}"
                    maxLength={6}
                    value={code}
                    onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    required
                    autoFocus
                    disabled={invalidated}
                    aria-invalid={Boolean(fields.code)}
                  />
                  {fields.code ? <b className="field__error">{fields.code}</b> : null}
                </label>
                {draft.devCode ? (
                  <p className="dev-code">
                    <Mail size={15} /> 开发模式验证码：<strong>{draft.devCode}</strong>
                  </p>
                ) : null}
                {error ? <p className="form-error">{error}</p> : null}
                <button type="submit" className="btn btn--primary btn--wide" disabled={busy || invalidated}>
                  {busy ? <LoaderCircle className="spin" size={17} /> : <CheckCircle2 size={17} />}
                  {busy ? '正在验证' : '验证并完成注册'}
                </button>
                <div className="code-actions">
                  <button type="button" onClick={() => setStep(2)} disabled={busy}>
                    <ArrowLeft size={14} /> 修改邮箱
                  </button>
                  <button type="button" onClick={() => void resend()} disabled={busy || cooldown > 0}>
                    {cooldown > 0 ? `${cooldown}s 后可重发` : '重新发送验证码'}
                  </button>
                </div>
              </form>
            </>
          ) : null}

          <div className="auth-switch">
            已经有账号？<Link to={`/login${queryString({ next: target === '/' ? null : target })}`}>去登录</Link>
          </div>
        </section>
      </div>
    </div>
  );
}

function RegisterAlreadyIn({ nickname, target }: { nickname: string; target: string }) {
  return (
    <div className="page-container narrow-page">
      <div className="state-card">
        <CheckCircle2 size={30} />
        <h1>你已经登录了</h1>
        <p>当前账号是「{nickname}」，不需要重复注册。</p>
        <div className="state-card__actions">
          <Link className="btn btn--primary" to={target}>
            {target === '/' ? '回到首页' : '继续访问'}
          </Link>
          <Link className="btn btn--ghost" to="/new">
            去发帖
          </Link>
        </div>
      </div>
    </div>
  );
}
