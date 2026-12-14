import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, Radar, ShieldCheck } from 'lucide-react';
import { emailPattern, maxEmailLength, maxPasswordLength, type SessionInfo } from '../shared/session-contract';
import { useAdaptiveUx } from './adaptive/AdaptiveProvider';
import { AdaptiveContrastNotice, AdaptiveNotice, AdaptiveTools } from './adaptive/AdaptiveTools';
import { useTaskDwell } from './adaptive/useTaskDwell';
import { SessionRequestError, signIn } from './sessionClient';
import './login.css';

const messages: Record<string, string> = {
  invalid_credentials: 'These sign-in details could not be verified. Check your email and password.',
  rate_limited: 'Too many sign-in attempts. Wait a minute and try again.',
  connection_error: 'Could not reach sign-in. Check your connection and try again.',
  session_unavailable: 'Sign-in is temporarily unavailable. Try again later.',
};

export default function Login({ onSignIn, focusHeading, sessionMessage }: {
  onSignIn: (session: SessionInfo) => void;
  focusHeading: boolean;
  sessionMessage?: string;
}) {
  const { visit, observe, clear, notice } = useAdaptiveUx();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [invalid, setInvalid] = useState<'email' | 'password'>();
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const emailField = useRef<HTMLInputElement>(null);
  const passwordField = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const emailHelp = notice?.kind === 'evaluator-email-hesitation';
  const showGuidance = notice?.kind === 'login-required' || notice?.kind === 'login-invalid';
  const emailDwell = useTaskDwell('evaluator-email-hesitation', !pending && !email.trim() && !emailHelp);

  useEffect(() => { visit('login'); }, [visit]);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => { if (focusHeading) heading.current?.focus(); }, [focusHeading]);

  function clearError() {
    setInvalid(undefined);
    setMessage('');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current) return;
    emailDwell.cancel();
    clear('evaluator-email-hesitation');
    const address = email.trim();
    const invalidField = !emailPattern.test(address) ? 'email' : !password ? 'password' : undefined;
    if (invalidField) {
      observe(!address || !password ? 'login-required' : 'login-invalid');
      setInvalid(invalidField);
      setMessage(invalidField === 'email' ? 'Enter the email address for your evaluator account.' : 'Enter your account password.');
      (invalidField === 'email' ? emailField : passwordField).current?.focus();
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    clearError();
    try {
      const session = await signIn(address, password, controller.signal);
      if (!controller.signal.aborted) onSignIn(session);
    } catch (error) {
      if (controller.signal.aborted) return;
      const code = error instanceof SessionRequestError ? error.code : 'session_unavailable';
      setMessage(messages[code] ?? messages.session_unavailable);
      if (code === 'invalid_credentials') {
        setPassword('');
        observe('login-invalid');
        requestAnimationFrame(() => passwordField.current?.focus());
      }
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return (
    <main className="login-page" aria-labelledby="login-title">
      <img className="login-background" src="./latent-login-background.jpg" alt="" />
      <header className="login-masthead">
        <a className="workbench-brand" href="#login" aria-label="LATENT sign in">
          <span className="brand-mark"><Radar size={24} aria-hidden="true" /></span>
          <span><strong>LATENT</strong><small>Engine diagnostics</small></span>
        </a>
        <AdaptiveTools placement="login" />
      </header>
      <div className="login-content">
        <div id="ux-tools-dock" className="login-dock" />
        <div className="login-introduction">
          <p className="login-qualification"><ShieldCheck size={16} aria-hidden="true" /> University research workspace</p>
          <p className="login-mission">Engine health<br />{' '}workbench</p>
          <p>Investigate simulated engine condition, review training alerts, and evaluate maintenance proposals.</p>
        </div>
        <form className="login-card" noValidate onSubmit={submit} aria-busy={pending}>
          <header>
            <h1 id="login-title" tabIndex={-1} ref={heading}>Sign in to LATENT</h1>
            <p>Use the account provided by your study organizer.</p>
          </header>
          {sessionMessage && <p className="login-session-message" role="status">{sessionMessage}</p>}
          <div className="login-field">
            <label htmlFor="login-email">Email address</label>
            <input id="login-email" type="email" ref={emailField} autoComplete="username" value={email}
              maxLength={maxEmailLength} required disabled={pending} aria-invalid={invalid === 'email' || undefined}
              aria-describedby={emailHelp ? 'login-email-guidance' : invalid === 'email' ? 'login-message' : undefined}
              onFocus={emailDwell.onFocus} onBlur={emailDwell.onBlur} onInput={emailDwell.onInput}
              onChange={event => { setEmail(event.target.value); clearError(); clear('evaluator-email-hesitation'); }} />
            {showGuidance && <p className="adaptive-field-hint">Enter the email address used to set up your evaluator account.</p>}
            <AdaptiveNotice page="login" kinds={['evaluator-email-hesitation']} id="login-email-guidance"
              onDismiss={() => emailField.current?.focus({ preventScroll: true })} />
          </div>
          <div className="login-field">
            <label htmlFor="login-password">Password</label>
            <input id="login-password" type="password" ref={passwordField} autoComplete="current-password" value={password}
              maxLength={maxPasswordLength} required disabled={pending} aria-invalid={invalid === 'password' || undefined}
              aria-describedby={invalid === 'password' ? 'login-message' : undefined}
              onChange={event => { setPassword(event.target.value); clearError(); }} />
            {showGuidance && <p className="adaptive-field-hint">Passwords are case-sensitive. Ask your study organizer for help signing in.</p>}
          </div>
          <button className="login-button" type="submit" disabled={pending}>
            {pending ? 'Signing in…' : 'Sign In'} <ArrowRight size={16} aria-hidden="true" />
          </button>
          <p id="login-message" className="login-message" data-invalid={Boolean(message)} role="status">{message}</p>
          <AdaptiveNotice page="login" kinds={['login-required', 'login-invalid']}
            onDismiss={() => emailField.current?.focus({ preventScroll: true })} />
          <AdaptiveContrastNotice page="login" onOverride={() => emailField.current?.focus()} />
        </form>
      </div>
    </main>
  );
}
