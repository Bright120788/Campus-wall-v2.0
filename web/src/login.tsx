import { useEffect, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  AtSign,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  Mail,
  ShieldCheck,
} from 'lucide-react';
import { api, errorMessage, queryString, safeNext } from './api';
import { useAuth } from './auth';
import { useMeta } from './meta';
import { Spinner, useToast } from './ui';

type Mode = 'password' | 'email';

export function LoginPage() {
  const { features } = useMeta();
  const { user, loading, signIn, signInWithEmail } = useAuth();
  const { notify } = useToast();
  const [params] = useSearchParams();
  const target = safeNext(params.get('next'));
  const [mode, setMode] = useState<Mode>('password');
  const [remember, setRemember] = useState(false);
  const [nickname, setNickname] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [devCode, setDevCode] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    document.title = '登录 · 十一校园墙';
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
  if (user) return <Navigate to={target} replace />;

  async function submitPassword(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await signIn(nickname.trim(), password, remember);
      notify('欢迎回来。', 'success');
    } catch (loginError) {
      setError(errorMessage(loginError));
    } finally {
      setBusy(false);
    }
  }

  async function sendCode() {
    if (!email.trim()) {
      setError('请先填写绑定的邮箱。');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const data = await api.post<{ sent: boolean; expiresIn: number; devCode?: string }>(
        '/api/auth/email/send',
        { email: email.trim() },
      );
      setCodeSent(true);
      setCooldown(60);
      setDevCode(data.devCode || '');
      notify('如果这个邮箱已绑定账号，验证码会在几分钟内送达。');
    } catch (sendError) {
      setError(errorMessage(sendError));
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(event: React.FormEvent) {
    event.preventDefault();
    if (!/^\d{6}$/.test(code)) {
      setError('请输入 6 位数字验证码。');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await signInWithEmail(email.trim(), code, remember);
      notify('登录成功。', 'success');
    } catch (verifyError) {
      setError(errorMessage(verifyError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-page page-container">
      <div className="auth-shell">
        <section className="auth-card" aria-labelledby="login-title">
          <header className="auth-card__head">
            <h1 id="login-title">回到校园墙</h1>
          </header>

          <div className="auth-tabs" role="tablist" aria-label="登录方式">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'password'}
              className={mode === 'password' ? 'is-active' : ''}
              disabled={busy}
              onClick={() => {
                setMode('password');
                setError('');
              }}
            >
              <LockKeyhole size={16} /> 昵称 + 密码
            </button>
            <button
              type="button"
              role="tab"
              disabled={busy || !features.emailEnabled}
              aria-selected={mode === 'email'}
              className={mode === 'email' ? 'is-active' : ''}
              onClick={() => {
                setMode('email');
                setError('');
              }}
            >
              <Mail size={16} /> 邮箱验证码
            </button>
          </div>

          {mode === 'password' ? (
            <form className="form-stack" onSubmit={submitPassword}>
              <label className="field">
                <span className="field__label">昵称</span>
                <input
                  type="text"
                  autoComplete="username"
                  value={nickname}
                  onChange={(event) => setNickname(event.target.value)}
                  placeholder="你注册时用的昵称"
                  required
                  autoFocus
                />
              </label>
              <label className="field">
                <span className="field__label">密码</span>
                <div className="input-affix">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="至少 8 位"
                    required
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
              </label>
              <label className="remember-login"><input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} /> 保持登录 30 天</label>
              {error ? <p className="form-error">{error}</p> : null}
              <button type="submit" className="btn btn--primary btn--wide" disabled={busy}>
                {busy ? <LoaderCircle className="spin" size={17} /> : <ArrowRight size={17} />}
                {busy ? '正在登录' : '登录'}
              </button>
            </form>
          ) : (
            <form className="form-stack" onSubmit={submitCode}>
              <label className="field">
                <span className="field__label">绑定邮箱</span>
                <div className="input-affix">
                  <AtSign size={17} className="input-affix__icon" />
                  <input
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="name@example.com"
                    required
                  />
                </div>
              </label>
              {!codeSent ? (
                <button
                  type="button"
                  className="btn btn--primary btn--wide"
                  onClick={() => void sendCode()}
                  disabled={busy}
                >
                  {busy ? <LoaderCircle className="spin" size={17} /> : <Mail size={17} />}
                  {busy ? '正在发送' : '验证邮箱'}
                </button>
              ) : (
                <>
                  <label className="field">
                    <span className="field__label">
                      6 位验证码 <em>10 分钟内有效</em>
                    </span>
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
                    />
                  </label>
                  {devCode ? (
                    <p className="dev-code">
                      <KeyRound size={15} /> 开发模式验证码：<strong>{devCode}</strong>
                    </p>
                  ) : null}
                  <label className="remember-login"><input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} /> 保持登录 30 天</label>
                  {error ? <p className="form-error">{error}</p> : null}
                  <button type="submit" className="btn btn--primary btn--wide" disabled={busy}>
                    {busy ? <LoaderCircle className="spin" size={17} /> : <ArrowRight size={17} />}
                    {busy ? '正在验证' : '登录'}
                  </button>
                  <div className="code-actions">
                    <button type="button" onClick={() => setCodeSent(false)} disabled={busy}>
                      换一个邮箱
                    </button>
                    <button type="button" onClick={() => void sendCode()} disabled={busy || cooldown > 0}>
                      {cooldown > 0 ? `${cooldown}s 后可重发` : '重新发送验证码'}
                    </button>
                  </div>
                </>
              )}
              {!codeSent && error ? <p className="form-error">{error}</p> : null}
            </form>
          )}

          <div className="auth-switch">
            还没有账号？<Link to={`/register${queryString({ next: target === '/' ? null : target })}`}>用学号注册</Link>
          </div>

          {features.demoAccounts ? <details className="demo-accounts">
            <summary>演示账号</summary>
            <div>
              <p>
                管理员：<code>admin</code> / <code>password</code>
              </p>
              <p>
                普通同学：<code>林间晚风</code> / <code>campus123</code>
              </p>
            </div>
          </details> : null}
        </section>

        <aside className="auth-aside" aria-label="校园墙说明">
          <div className="auth-aside__quote">
            <span className="quote-mark" aria-hidden="true">
              “
            </span>
            <blockquote>
              在十一，听见每一种声音。
              <br />
              也记住每一种声音都有自己的主人。
            </blockquote>
          </div>
          <div className="auth-aside__points">
            <div>
              <ShieldCheck size={18} />
              <span>
                <strong>只对在校同学开放</strong>
                学号与姓名会和学校名单核验。
              </span>
            </div>
            <div>
              <LockKeyhole size={18} />
              <span>
                <strong>昵称发言，真名不公开</strong>
                真名和学号仅用于身份核验与后台管理。
              </span>
            </div>
          </div>
          <p className="auth-aside__foot">北京市十一学校 · 学生自建项目</p>
        </aside>
      </div>
    </div>
  );
}
