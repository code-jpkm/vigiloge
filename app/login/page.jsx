'use client';
import { useEffect, useState } from 'react';
import { api } from '@/components/api';
import { ShieldCheck } from 'lucide-react';
import { Field, ErrorText } from '@/components/ui';

export default function Login() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [answer, setAnswer] = useState('');
  const [code, setCode] = useState('');
  const [twoStep, setTwoStep] = useState(false);
  const [captcha, setCaptcha] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const newCaptcha = () => api('/api/auth/captcha').then((c) => { setCaptcha(c); setAnswer(''); }).catch(() => {});
  useEffect(() => { newCaptcha(); }, []);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api('/api/auth/login', { method: 'POST', body: { username, password, code: twoStep ? code : undefined, captcha: answer, captchaToken: captcha?.token } });
      window.location.href = { LOADER: '/load', RECEIVER: '/receive', TRANSPORTER: '/portal', PATROL: '/patrol' }[r.user.role] || '/home';
    } catch (err) {
      if (err.data?.twoStep) setTwoStep(true);
      setError(err.message);
      setBusy(false);
      newCaptcha();
    }
  };

  return (
    <main className="login">
      <form className="login-card col" onSubmit={submit}>
        <div>
          <div className="login-mark"><ShieldCheck size={28} strokeWidth={2.2} /></div>
          <h1 style={{ marginTop: 16, fontSize: '2rem' }}>Sign in to <em>Vigilode</em></h1>
          <p className="muted small" style={{ marginTop: 6 }}>Every tonne watched, from weighbridge to weighbridge.</p>
        </div>
        <Field label="Username">
          <input type="text" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" required />
        </Field>
        <Field label="Password">
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </Field>
        {captcha && !captcha.off ? (
          <Field label="Type the five numbers in the picture">
            <div className="row">
              <span dangerouslySetInnerHTML={{ __html: captcha.svg }} style={{ lineHeight: 0 }} />
              <button type="button" className="btn ghost sm" onClick={newCaptcha}>New picture</button>
            </div>
            <input type="text" className="num" inputMode="numeric" maxLength={5} value={answer} onChange={(e) => setAnswer(e.target.value.replace(/\D/g, ''))} required />
          </Field>
        ) : null}
        {twoStep ? (
          <Field label="6-digit code from your authenticator app">
            <input type="text" className="num" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoFocus required data-testid="otp" />
          </Field>
        ) : null}
        <ErrorText>{error}</ErrorText>
        <button className="btn amber big" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <a className="small muted" href="/tip" style={{ textAlign: 'center' }}>Seen material being stolen? Report it without signing in.</a>
      </form>
    </main>
  );
}
